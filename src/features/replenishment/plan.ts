import { formatMoney } from '../../lib/money'
import { tryCalculateCartLinePricing, tryCalculateCartLineTotal, type QuantityPricingBreakdown } from '../../lib/quantity-pricing'
import type { CartLine, PublicProduct } from '../../types/domain'
import { reconcileCartLines } from '../cart/CartProvider'
import { ABSOLUTE_MAX_UNITS, orderLimitsFor, type OrderLimits } from '../cart/cartOrderLimits'
import { validateCartLine } from '../cart/cartValidation'
import { repeatLine } from '../checkout/repeat-order'
import { productBenefit } from '../store/StoreProductConfigurator'
import { fromCartLine, listItemKey, type ListItem } from './items'
import type { ListSnapshot, ListSource } from './queries'

export { combineItems, fromCartLine, listItemKey, MAX_LIST_ITEMS, type ListItem } from './items'
export type Selection = Record<string, number>
export type ListRow = {
  key: string
  item: ListItem
  name: string
  category: { id: string; name: string } | null
  product: PublicProduct | undefined
  optionNames: string[]
  issue: string | null
  cap: number | null
  inCart: number
  hasNotes: boolean
  addsLine: boolean
  previousTotal: number
  total: number | null
  priceChanged: boolean
  target: number
  added: number
  delta: number
  offer: string | null
}

export interface ListPlan {
  limits: OrderLimits
  rows: ListRow[]
  lines: CartLine[]
  issues: string[]
  blocked: boolean
  addedUnits: number
  totalUnits: number
  lineCount: number
  subtotal: number
  cartSubtotal: number | null
  minimum: number
  currency: string
  locale: string
}

function sumMoney(first: number | null, second: number | null) {
  if (first === null || second === null) return null
  const total = first + second
  return Number.isSafeInteger(total) ? total : null
}

function sumPrices(lines: readonly CartLine[]) {
  return lines.reduce<number | null>((total, line) => sumMoney(total, tryCalculateCartLineTotal(line)), 0)
}

type CartMatch = { quantity: number; notedTotal: number | null; hasNotes: boolean; plainIndex?: number }

// Notes split checkout prices but not a shopper's target. Only the unannotated
// line may grow. Keep the other lines intact, including their pricing scopes.
function indexCart(lines: readonly CartLine[]) {
  const matches = new Map<string, CartMatch>()
  lines.forEach((line, index) => {
    const key = listItemKey(fromCartLine(line))
    const match = matches.get(key) ?? { quantity: 0, notedTotal: 0, hasNotes: false }
    match.quantity += line.quantity
    if (line.notes.trim()) {
      match.notedTotal = sumMoney(match.notedTotal, tryCalculateCartLineTotal(line))
      match.hasNotes = true
    } else match.plainIndex = index
    matches.set(key, match)
  })
  return matches
}

function offerLabel(product: PublicProduct, pricing: QuantityPricingBreakdown, snapshot: ListSnapshot, now: Date) {
  const amount = (value: number) => formatMoney(value, snapshot.source.currencyCode, snapshot.source.locale)
  const threshold = pricing.appliedQuantityThreshold
  if (threshold) return `Desde ${threshold.minimumQuantity} unidades · ${amount(threshold.unitPriceCents)} c/u`
  if (pricing.appliedQuantityPrices.length) {
    return pricing.appliedQuantityPrices.map(pack => `${pack.quantity} por ${amount(pack.totalPriceCents)}`).join(' · ')
  }
  const benefit = productBenefit(product, snapshot.meta.restaurant, now)
  return benefit ? `${benefit.label} · ${benefit.detail}` : null
}

function checkItem(item: ListSource['items'][number], line: CartLine | undefined, product: PublicProduct | undefined, cap: number | null) {
  if (!product || !line) return 'Ya no está publicado.'
  if (cap === 0) return 'Sin stock por ahora.'
  if (!product.available) return 'No disponible por ahora.'
  if (line.selectedOptions.length !== item.optionIds.length || validateCartLine(line, product).length) {
    return 'Cambiaron las opciones. Revisá el producto.'
  }
  return null
}

function checkBasket(lines: CartLine[], products: Map<string, PublicProduct>, caps: Map<string, number>) {
  const totals = new Map<string, number>()
  const issues = new Set<string>()
  for (const line of lines) {
    const product = products.get(line.productId)
    const issue = validateCartLine(line, product)[0]
    if (issue) issues.add(`Revisá ${line.productName} en tu carrito antes de continuar.`)
    totals.set(line.productId, (totals.get(line.productId) ?? 0) + line.quantity)
  }
  // Availability is shared by all configurations of one SKU. Each option
  // combination is priced separately but cannot consume the same stock twice.
  for (const [productId, units] of totals) {
    const cap = caps.get(productId)
    if (cap === undefined || units <= cap) continue
    const name = products.get(productId)?.name ?? 'Producto'
    issues.add(`${name} · Hay ${units} unidades entre todas las opciones y podés llevar hasta ${cap}. Ajustá la cantidad.`)
  }
  return issues
}

/** Project a target basket without mutating either the list or the live cart.
 * A missing key means "not this time". A selected target is not an increment.
 * Never clamp a selection or let its order determine which items are included.
 */
export function buildListPlan(
  snapshot: ListSnapshot,
  basket: readonly CartLine[],
  selection: Selection,
  now = new Date(snapshot.source.serverNow),
): ListPlan {
  const { source, meta } = snapshot
  const limits = orderLimitsFor(source.maxOrderUnits)
  const products = new Map(snapshot.products.map(product => [product.id, product]))
  const categories = new Map(meta.categories.map(({ id, name }) => [id, { id, name }]))
  // A cap equal to the store limit does not indicate a shortage. The server
  // deliberately hides inventory beyond the amount one order can contain.
  const caps = new Map(source.stockCaps
    .filter(({ quantity }) => quantity < limits.maxUnits)
    .map(({ productId, quantity }) => [productId, quantity]))
  const existing = reconcileCartLines(basket, snapshot.products, now)
  const byKey = indexCart(existing)
  const lines = [...existing]
  const issues = new Set<string>()
  if (!(meta.restaurant.acceptsOrders ?? meta.restaurant.isOpen)) issues.add('Esta tienda tiene los pedidos pausados.')
  const remaining = new Set(Object.keys(selection))
  const rows = source.items.map((saved): ListRow => {
    const { productId, quantity, optionIds } = saved
    const item = { productId, quantity, optionIds }
    const key = listItemKey(item)
    const selected = remaining.delete(key)
    const target = selection[key] ?? quantity
    const product = products.get(productId)
    const cap = caps.get(productId) ?? null
    const line = product ? repeatLine(saved, product, now) : undefined
    const name = line?.productName ?? saved.name
    const match = byKey.get(key)
    const position = match?.plainIndex
    const before = position === undefined ? undefined : existing[position]
    const inCart = match?.quantity ?? 0
    const hasNotes = match?.hasNotes ?? false
    const validQuantity = Number.isInteger(target) && target > 0 && target <= ABSOLUTE_MAX_UNITS
    const issue = validQuantity ? checkItem(saved, line, product, cap) : `Elegí entre 1 y ${ABSOLUTE_MAX_UNITS} unidades.`
    if (selected && issue) issues.add(`${name} · ${issue}`)
    const missing = Math.max(0, target - inCart)
    const plainQuantity = (before?.quantity ?? 0) + missing
    const requested = line && !issue && plainQuantity > 0
      ? { ...(before ?? line), key: before?.key ?? key, quantity: plainQuantity }
      : null
    const added = selected && requested ? missing : 0
    if (added && requested) {
      if (position === undefined) lines.push(requested)
      else lines[position] = requested
    }
    const pricing = requested ? tryCalculateCartLinePricing(requested) : null
    const plainTotal = requested ? pricing?.totalCents ?? null : 0
    const beforeTotal = before ? tryCalculateCartLineTotal(before) : 0
    const total = issue ? null : sumMoney(plainTotal, match ? match.notedTotal : 0)
    return {
      key, item, name, product, issue, cap, inCart, hasNotes, target, added, total,
      addsLine: added > 0 && position === undefined,
      category: product ? categories.get(product.categoryId) ?? null : null,
      optionNames: line?.selectedOptions.map(option => option.name) ?? [],
      previousTotal: saved.lineTotalCents,
      priceChanged: total !== null && !hasNotes && target >= inCart && target === quantity && total !== saved.lineTotalCents,
      // Crossing a volume threshold can reprice the units already in the cart.
      delta: added && plainTotal !== null && beforeTotal !== null ? plainTotal - beforeTotal : 0,
      offer: product && pricing && !hasNotes ? offerLabel(product, pricing, snapshot, now) : null,
    }
  })

  if (remaining.size) issues.add('Cambió tu lista. Volvé a elegir los productos.')
  const totalUnits = lines.reduce((total, line) => total + line.quantity, 0)
  if (totalUnits > limits.maxUnits) issues.add(`Son ${totalUnits} unidades. Elegí hasta ${limits.maxUnits} por pedido.`)
  for (const issue of checkBasket(lines, products, caps)) issues.add(issue)
  // An oversized selection can exceed the safe integer range even if each
  // individual price fits. Only quote totals that can be represented exactly.
  const subtotal = sumPrices(lines)
  const cartSubtotal = sumPrices(existing)
  if (subtotal === null || cartSubtotal === null) issues.add('El importe supera el máximo admitido. Reducí la selección.')
  return {
    limits, rows, lines, issues: [...issues], blocked: issues.size > 0,
    addedUnits: rows.reduce((sum, row) => sum + row.added, 0),
    totalUnits, lineCount: lines.length,
    subtotal: subtotal ?? 0, cartSubtotal,
    minimum: source.minimumOrderCents, currency: source.currencyCode, locale: source.locale,
  }
}

export function reviewedLines(plan: ListPlan): CartLine[] {
  if (plan.blocked || !plan.addedUnits) return []
  const additions = new Set(plan.rows.filter(row => row.addsLine).map(row => row.key))
  return plan.lines.map(line => additions.has(line.key) ? { ...line, key: crypto.randomUUID() } : line)
}
