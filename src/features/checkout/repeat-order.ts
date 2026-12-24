import { z } from 'zod'
import { cartProductName } from '../../lib/catalog-presentation'
import { currentProductPrice } from '../../lib/money'
import { calculateCartLineTotal, cartLineConfigurationKey } from '../../lib/quantity-pricing'
import { supabase } from '../../lib/supabase/client'
import type { CartLine, PublicProduct } from '../../types/domain'
import { reconcileCartLines } from '../cart/CartProvider'
import { validateCartLine } from '../cart/cartValidation'
import { MAX_ORDER_LINES, MAX_ORDER_UNITS } from '../cart/cartOrderLimits'
import { fetchPublicProductsByIds } from '../public-menu/api'

const amount = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
export const sourceSchema = z.object({
  actionId: z.uuid(),
  serverNow: z.iso.datetime({ offset: true }),
  minimumOrderCents: amount,
  currencyCode: z.string().regex(/^[A-Z]{3}$/),
  locale: z.string(),
  stockCaps: z.array(z.object({ productId: z.uuid(), quantity: z.number().int().nonnegative() })).max(50 + MAX_ORDER_LINES),
  items: z.array(z.object({
    productId: z.uuid().nullable(),
    name: z.string().min(1).max(160),
    quantity: z.number().int().min(1).max(100),
    lineTotalCents: amount,
    optionIds: z.array(z.uuid().nullable()).max(30),
  })).max(50),
})
export type RepeatSource = z.infer<typeof sourceSchema>
export type RepeatAccess = { actionId: string; recoveryToken: string; expiresAt: string }

type ReviewLine = { line: CartLine; previousTotal: number; previousQuantity: number; inCart: number }

export function repeatLine(item: RepeatSource['items'][number], product: PublicProduct, now: Date): CartLine {
  return {
    key: product.id,
    productId: product.id,
    productName: cartProductName(product),
    productImagePath: product.imagePath,
    quantity: item.quantity,
    notes: '',
    unitPriceCents: currentProductPrice(product, now),
    quantityPrices: product.quantityPrices,
    quantityThreshold: product.quantityThreshold ?? null,
    selectedOptions: product.optionGroups.flatMap(group => group.options
      .filter(option => item.optionIds.includes(option.id))
      .map(option => ({ id: option.id, name: option.name, groupName: group.name, priceDeltaCents: option.priceDeltaCents }))),
  }
}

// Account reads include stock for the complete basket. The temporary guest
// confirmation only describes its own lines, so it never supplies a basket.
export function buildRepeatReview(source: RepeatSource, products: readonly PublicProduct[], basket: readonly CartLine[] = []) {
  const productById = new Map(products.map(product => [product.id, product]))
  const now = new Date(source.serverNow)
  const stock = new Map(source.stockCaps.map(cap => [cap.productId, cap.quantity]))
  const used = new Map<string, number>()
  const groups = new Map<string, ReviewLine>()
  const notices: Array<{ name: string; reason: string }> = []
  let totalUnits = 0
  let blocked = false

  // Always protect the existing cart, including notes and variant choices.
  // Only additions may be capped, and those changes need explicit review.
  for (const line of reconcileCartLines(basket, products, now)) {
    const product = productById.get(line.productId)
    const units = (used.get(line.productId) ?? 0) + line.quantity
    used.set(line.productId, units)
    totalUnits += line.quantity
    const issue = validateCartLine(line, product)[0]
    if (issue || units > (stock.get(line.productId) ?? Infinity)) {
      blocked = true
      notices.push({ name: line.productName, reason: 'Revisá este producto en tu carrito antes de combinar.' })
    }
    groups.set(cartLineConfigurationKey(line), {
      line, previousTotal: 0, previousQuantity: 0, inCart: line.quantity,
    })
  }
  const initialUnits = totalUnits
  if (totalUnits > MAX_ORDER_UNITS || groups.size > MAX_ORDER_LINES) {
    blocked = true
    notices.push({ name: 'Tu carrito', reason: 'Reducí las cantidades o los renglones antes de combinar.' })
  }

  for (const item of source.items) {
    const product = item.productId ? productById.get(item.productId) : undefined
    if (!product?.available) {
      notices.push({ name: item.name, reason: product ? 'No está disponible ahora.' : 'El producto ya no está publicado.' })
      continue
    }
    const current = repeatLine(item, product, now)
    if (current.selectedOptions.length !== item.optionIds.length || validateCartLine(current, product).length > 0) {
      notices.push({ name: item.name, reason: 'Cambiaron las opciones. Revisalas en la ficha del producto.' })
      continue
    }
    const key = cartLineConfigurationKey(current)
    const prior = groups.get(key)
    if (!prior && groups.size >= MAX_ORDER_LINES) {
      notices.push({ name: item.name, reason: 'Se alcanzó el límite de 25 renglones.' })
      continue
    }
    const usedUnits = used.get(product.id) ?? 0
    const remainingStock = (stock.get(product.id) ?? Infinity) - usedUnits
    const quantity = Math.max(0, Math.min(item.quantity, MAX_ORDER_UNITS - totalUnits, remainingStock))
    if (quantity < item.quantity) {
      const reason = remainingStock < item.quantity && remainingStock <= MAX_ORDER_UNITS - totalUnits
        ? (quantity ? `Disponibilidad actual: se incluyen ${quantity} de ${item.quantity} unidades.` : 'No quedan unidades para este renglón.')
        : (quantity ? `Límite de 100 unidades: se incluyen ${quantity} de ${item.quantity}.` : 'Se alcanzó el límite de 100 unidades.')
      notices.push({ name: item.name, reason })
    }
    if (quantity <= 0) continue
    groups.set(key, {
      line: { ...(prior?.line ?? current), quantity: quantity + (prior?.line.quantity ?? 0) },
      inCart: prior?.inCart ?? 0,
      previousTotal: item.lineTotalCents + (prior?.previousTotal ?? 0),
      previousQuantity: item.quantity + (prior?.previousQuantity ?? 0),
    })
    used.set(product.id, usedUnits + quantity)
    totalUnits += quantity
  }

  const rows = [...groups.values()].map(row => ({
    ...row, total: calculateCartLineTotal(row.line),
    onOffer: row.line.unitPriceCents < (productById.get(row.line.productId)?.basePriceCents ?? 0),
  }))
  return {
    rows, notices, totalUnits, blocked, addedUnits: totalUnits - initialUnits,
    subtotal: rows.reduce((sum, row) => sum + row.total, 0),
    minimum: source.minimumOrderCents,
    currency: source.currencyCode,
    locale: source.locale,
  }
}

export async function loadRepeatReview(slug: string, access: RepeatAccess) {
  const { actionId, recoveryToken, expiresAt } = access
  if (Date.parse(expiresAt) <= Date.now()) throw new Error('El acceso a la confirmación venció.')
  const { data, error } = await supabase.functions.invoke('recover-order', {
    body: { actionId, recoveryToken, repeatStoreSlug: slug },
  })
  const parsed = sourceSchema.safeParse(data)
  if (error || !parsed.success || parsed.data.actionId !== actionId) {
    throw new Error('No pudimos consultar la recompra desde esta confirmación.')
  }
  const ids = [...new Set(parsed.data.items.flatMap(item => item.productId ? [item.productId] : []))]
  const { products } = await fetchPublicProductsByIds(slug, ids, 'store')
  return buildRepeatReview(parsed.data, products)
}
