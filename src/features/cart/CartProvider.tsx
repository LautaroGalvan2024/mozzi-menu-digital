import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react'
import { currentProductPrice } from '../../lib/money'
import { tryCalculateCartLineTotal, cartLineConfigurationKey } from '../../lib/quantity-pricing'
import type { CartLine, PublicProduct } from '../../types/domain'
import { commerceStorageKey, type CommerceChannel } from '../../lib/commerce-channel'
import { cartProductName } from '../../lib/catalog-presentation'
import { ABSOLUTE_MAX_UNITS as MAX_CART_LINE_QUANTITY, MAX_ORDER_UNITS } from '../../lib/order-limits'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const MAX_MONEY_CENTS = 1_000_000_000_000

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function validMoney(value: unknown): value is number {
  return Number.isInteger(value) && Number(value) >= 0 && Number(value) <= MAX_MONEY_CENTS
}

function validText(value: unknown, maximum: number): value is string {
  return typeof value === 'string' && value.length <= maximum
}

function parseCartLine(value: unknown): CartLine | null {
  if (!isRecord(value) || typeof value.key !== 'string' || !UUID.test(value.key) || typeof value.productId !== 'string' || !UUID.test(value.productId)) return null
  if (!validText(value.productName, 160) || !(value.productImagePath === null || validText(value.productImagePath, 1_024))) return null
  if (!Number.isInteger(value.quantity) || Number(value.quantity) < 1 || Number(value.quantity) > MAX_CART_LINE_QUANTITY || !validText(value.notes, 300) || !validMoney(value.unitPriceCents)) return null

  const rawPrices = value.quantityPrices === undefined ? [] : value.quantityPrices
  const threshold = value.quantityThreshold ?? null
  if (threshold !== null && (!isRecord(threshold) || !Number.isInteger(threshold.minimumQuantity) || Number(threshold.minimumQuantity) < 2 || Number(threshold.minimumQuantity) > 100 || !validMoney(threshold.unitPriceCents))) return null
  const quantityThreshold = threshold === null ? null : { minimumQuantity: Number(threshold.minimumQuantity), unitPriceCents: Number(threshold.unitPriceCents) }
  if (!Array.isArray(rawPrices) || rawPrices.length > 19) return null
  const seenQuantities = new Set<number>()
  const quantityPrices: CartLine['quantityPrices'] = []
  for (const price of rawPrices) {
    if (!isRecord(price) || !Number.isInteger(price.quantity) || Number(price.quantity) < 2 || Number(price.quantity) > 20 || !validMoney(price.totalPriceCents) || seenQuantities.has(Number(price.quantity))) return null
    seenQuantities.add(Number(price.quantity))
    quantityPrices.push({ quantity: Number(price.quantity), totalPriceCents: Number(price.totalPriceCents) })
  }

  if (!Array.isArray(value.selectedOptions) || value.selectedOptions.length > 30) return null
  const selectedOptions: CartLine['selectedOptions'] = []
  for (const option of value.selectedOptions) {
    if (!isRecord(option) || typeof option.id !== 'string' || !UUID.test(option.id) || !validText(option.groupName, 120) || !validText(option.name, 120) || !validMoney(option.priceDeltaCents)) return null
    selectedOptions.push({
      id: option.id,
      groupName: option.groupName,
      name: option.name,
      priceDeltaCents: Number(option.priceDeltaCents),
    })
  }

  return {
    key: value.key,
    productId: value.productId,
    productName: value.productName,
    productImagePath: value.productImagePath,
    quantity: Number(value.quantity),
    notes: value.notes,
    unitPriceCents: Number(value.unitPriceCents),
    quantityPrices,
    quantityThreshold,
    selectedOptions,
  }
}

interface CartContextValue {
  channel: CommerceChannel
  restaurantSlug: string | null
  lines: CartLine[]
  itemCount: number
  priceChanges: string[]
  subtotalCents: number
  amountInvalid: boolean
  storageWarning: boolean
  activateRestaurant: (slug: string, channel?: CommerceChannel) => void
  reconcileProducts: (products: readonly PublicProduct[], serverNow?: Date) => void
  addLine: (line: CartLine) => void
  replaceLine: (key: string, line: CartLine) => void
  replaceReviewedLines: (next: CartLine[]) => boolean
  updateQuantity: (key: string, quantity: number) => void
  removeLine: (key: string) => void
  clear: () => void
}

const CartContext = createContext<CartContextValue | null>(null)

function storageKey(slug: string, channel: CommerceChannel = 'menu') {
  return commerceStorageKey('cart', slug, channel)
}

export function parseStoredCart(value: string | null, channel: CommerceChannel = 'store'): CartLine[] {
  if (!value) return []
  try {
    const parsed: unknown = JSON.parse(value)
    if (!Array.isArray(parsed)) return []
    const lines = parsed.map(parseCartLine)
    return lines.every((line): line is CartLine => line !== null) ? normalizeCartLines(lines, channel) : []
  } catch {
    return []
  }
}

function readCart(slug: string, channel: CommerceChannel): CartLine[] {
  try {
    return parseStoredCart(localStorage.getItem(storageKey(slug, channel)), channel)
  } catch {
    return []
  }
}

/**
 * Coalesces equal configurations independently of how they were added. Valid
 * carts (at most 900 units total) end up with one canonical line, so quantity
 * pricing cannot change because an older client persisted `[1, 1]` instead of
 * `[2]`. Extra chunks only keep an already-invalid (>900 units) cart editable.
 */
export function normalizeCartLines(lines: readonly CartLine[], channel: CommerceChannel = 'store'): CartLine[] {
  const chunkSize = channel === 'menu' ? MAX_ORDER_UNITS : MAX_CART_LINE_QUANTITY
  const groups = new Map<string, { firstIndex: number; lines: CartLine[] }>()
  lines.forEach((line, index) => {
    const configuration = cartLineConfigurationKey(line)
    const current = groups.get(configuration)
    if (current) current.lines.push(line)
    else groups.set(configuration, { firstIndex: index, lines: [line] })
  })

  const replacements = new Map<number, CartLine[]>()
  for (const group of groups.values()) {
    const totalQuantity = group.lines.reduce((total, line) => total + line.quantity, 0)
    const template = group.lines.at(-1)!
    const keys = group.lines.map((line) => line.key)
    const normalized: CartLine[] = []
    let remaining = totalQuantity
    let chunkIndex = 0
    while (remaining > 0) {
      const quantity = Math.min(chunkSize, remaining)
      normalized.push({
        ...template,
        key: keys[chunkIndex] ?? crypto.randomUUID(),
        notes: template.notes.trim(),
        quantity,
      })
      remaining -= quantity
      chunkIndex += 1
    }
    replacements.set(group.firstIndex, normalized)
  }

  return lines.flatMap((line, index) => {
    const group = groups.get(cartLineConfigurationKey(line))!
    return group.firstIndex === index ? replacements.get(index)! : []
  })
}

export function addOrMergeCartLine(lines: readonly CartLine[], incoming: CartLine, channel: CommerceChannel = 'store'): CartLine[] {
  return normalizeCartLines([...lines, { ...incoming, notes: incoming.notes.trim() }], channel)
}

export function reconcileCartLines(
  lines: readonly CartLine[],
  products: readonly PublicProduct[],
  now = new Date(),
  channel: CommerceChannel = 'store',
): CartLine[] {
  const productById = new Map(products.map((product) => [product.id, product]))
  return normalizeCartLines(lines.map((line) => {
    const product = productById.get(line.productId)
    if (!product) return line
    const optionById = new Map(product.optionGroups.flatMap((group) =>
      group.options.map((option) => [option.id, {
        id: option.id,
        groupName: group.name,
        name: option.name,
        priceDeltaCents: option.priceDeltaCents,
      }] as const),
    ))
    return {
      ...line,
      productName: cartProductName(product),
      productImagePath: product.imagePath,
      unitPriceCents: currentProductPrice(product, now),
      quantityPrices: product.quantityPrices,
      quantityThreshold: product.quantityThreshold ?? null,
      selectedOptions: line.selectedOptions.map((option) => optionById.get(option.id) ?? option),
    }
  }), channel)
}

// Older open storefront tabs discard the entire persisted cart if any line
// exceeds 100. Fragment only on disk. normalizeCartLines restores the original
// key and quantity before any pricing, review or checkout.
export function serializeCart(lines: readonly CartLine[]) {
  return JSON.stringify(lines.flatMap(line => {
    if (line.quantity <= MAX_ORDER_UNITS) return [line]
    const parts: CartLine[] = []
    for (let left = line.quantity; left > 0; left -= MAX_ORDER_UNITS) {
      parts.push({
        ...line,
        key: parts.length ? crypto.randomUUID() : line.key,
        quantity: Math.min(left, MAX_ORDER_UNITS),
      })
    }
    return parts
  }))
}

type CartState = { lines: CartLine[]; priceChanges: string[]; storageWarning?: boolean }

export function CartProvider({ children }: PropsWithChildren) {
  const [restaurantSlug, setRestaurantSlug] = useState<string | null>(null)
  const [channel, setChannel] = useState<CommerceChannel>('menu')
  const [{ lines, priceChanges, storageWarning = false }, setCart] = useState<CartState>({ lines: [], priceChanges: [] })
  const pricingClock = useRef<{
    restaurantSlug: string
    channel: CommerceChannel
    serverAtMs: number
    clientAtMs: number
  } | null>(null)

  // When a write fails, the in-memory basket is newer than storage. Never
  // replace it with stale lines to resolve another tab's edits.
  const unsaved = useRef(new Map<string, CartLine[]>())
  function saveCart(key: string | null, next: CartLine[], changes: string[] = []): CartState {
    if (!key) return { lines: next, priceChanges: changes }
    try {
      localStorage.setItem(key, serializeCart(next))
      unsaved.current.delete(key)
    } catch {
      unsaved.current.set(key, next)
    }
    return { lines: next, priceChanges: changes, storageWarning: unsaved.current.has(key) }
  }

  const persist = useCallback(
    (next: CartLine[]) => {
      setCart(saveCart(restaurantSlug && storageKey(restaurantSlug, channel), next))
    },
    [restaurantSlug, channel],
  )

  const reconcileProducts = useCallback((products: readonly PublicProduct[], serverNow?: Date) => {
    const serverAtMs = serverNow?.getTime()
    if (restaurantSlug && serverAtMs !== undefined && Number.isFinite(serverAtMs)) {
      pricingClock.current = { restaurantSlug, channel, serverAtMs, clientAtMs: Date.now() }
    }
    const clock = pricingClock.current
    const pricingNow = serverNow ?? (clock && clock.restaurantSlug === restaurantSlug && clock.channel === channel
      ? new Date(clock.serverAtMs + Math.max(0, Date.now() - clock.clientAtMs))
      : new Date())
    setCart((current) => {
      const next = reconcileCartLines(current.lines, products, pricingNow, channel)
      if (JSON.stringify(next) === JSON.stringify(current.lines)) return current
      const priorByKey = new Map(current.lines.map(line => [line.key, line]))
      const changed = new Set(current.priceChanges)
      for (const line of next) {
        const before = priorByKey.get(line.key)
        if (before && before.quantity === line.quantity && tryCalculateCartLineTotal(before) !== tryCalculateCartLineTotal(line)) changed.add(line.productName)
      }
      return saveCart(restaurantSlug && storageKey(restaurantSlug, channel), next, [...changed])
    })
  }, [restaurantSlug, channel])

  const subtotal = useMemo(() => {
    let sum = 0
    for (const line of lines) {
      const amount = tryCalculateCartLineTotal(line)
      if (amount === null || !Number.isSafeInteger(sum + amount)) return null
      sum += amount
    }
    return sum
  }, [lines])
  const value = useMemo<CartContextValue>(
    () => ({
      restaurantSlug,
      channel,
      lines, priceChanges,
      itemCount: lines.reduce((sum, line) => sum + line.quantity, 0),
      subtotalCents: subtotal ?? 0,
      amountInvalid: subtotal === null,
      storageWarning,
      activateRestaurant: (slug, nextChannel = 'menu') => {
        if (slug === restaurantSlug && nextChannel === channel) return
        setRestaurantSlug(slug)
        setChannel(nextChannel)
        const cached = unsaved.current.get(storageKey(slug, nextChannel))
        setCart({ lines: cached ?? readCart(slug, nextChannel), priceChanges: [], storageWarning: !!cached })
      },
      reconcileProducts,
      addLine: (line) => persist(addOrMergeCartLine(lines, line, channel)),
      replaceLine: (key, replacement) => persist(normalizeCartLines(lines.map(line => line.key === key ? { ...replacement, key } : line), channel)),
      updateQuantity: (key, quantity) => {
        if (quantity < 1) persist(lines.filter((line) => line.key !== key))
        else persist(normalizeCartLines(lines.map((line) => (
          line.key === key
            ? { ...line, quantity: Math.min(channel === 'menu' ? MAX_ORDER_UNITS : MAX_CART_LINE_QUANTITY, quantity) }
            : line
        )), channel))
      },
      replaceReviewedLines: (next) => {
        if (!restaurantSlug || channel !== 'store') return false
        try {
          const stored = localStorage.getItem(storageKey(restaurantSlug, channel))
          const current = parseStoredCart(stored)
          const reviewed = parseStoredCart(JSON.stringify(lines))
          if (!unsaved.current.has(storageKey(restaurantSlug, channel)) && JSON.stringify(current) !== JSON.stringify(reviewed)) {
            setCart({ lines: current, priceChanges: [] })
            return false
          }
        } catch { /* A storage-disabled cart can still be edited in memory. */ }
        persist(normalizeCartLines(next))
        return true
      },
      removeLine: (key) => persist(lines.filter((line) => line.key !== key)),
      clear: () => persist([]),
    }),
    [lines, subtotal, priceChanges, storageWarning, persist, reconcileProducts, restaurantSlug, channel],
  )
  return <CartContext.Provider value={value}>{children}</CartContext.Provider>
}

export function useCart() {
  const value = useContext(CartContext)
  if (!value) throw new Error('useCart requiere CartProvider')
  return value
}
