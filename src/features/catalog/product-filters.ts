import { z } from 'zod'
import type { RestaurantRow } from '../restaurants/useRestaurant'
import { hasShelfSignOffer } from './shelf-sign-pricing'

export type Availability = 'all' | 'available' | 'unavailable'
export type ProductFilters = {
  availability: Availability
  category: string
  noPhoto: boolean
  offer: boolean
  noStock: boolean
}

export const initialFilters: ProductFilters = {
  availability: 'all', category: '', noPhoto: false, offer: false, noStock: false,
}

export type InventoryPolicy = 'untracked' | 'tracked' | 'paused' | 'counting'

export function inventoryPolicy(restaurant?: Pick<RestaurantRow, 'inventory_mode' | 'inventory_cutover_id'>): InventoryPolicy {
  if (restaurant?.inventory_cutover_id) return 'counting'
  if (restaurant?.inventory_mode === 'paused') return 'paused'
  return restaurant?.inventory_mode === 'enforced' ? 'tracked' : 'untracked'
}

const amount = z.union([z.number(), z.string().regex(/^\d+$/)]).transform(Number).pipe(z.int().nonnegative())
const balance = z.object({ on_hand: amount, reserved: amount })
const visibility = z.object({ active: z.boolean().optional(), deleted_at: z.string().nullish() })
const family = visibility.extend({ image_path: z.string().nullable() })
const statusFields = z.object({
  id: z.uuid(), active: z.boolean(), available: z.boolean(),
  categories: visibility.nullable(),
  product_families: family.nullish(),
  inventory_balances: z.union([balance, z.array(balance).max(1)]).nullish(),
})
const offerFields = z.object({
  base_price_cents: amount,
  promotional_price_cents: amount.nullable(),
  promotion_starts_at: z.string().nullable(),
  promotion_ends_at: z.string().nullable(),
  quantity_threshold_minimum: z.int().min(2).max(100).nullish(),
  quantity_threshold_unit_price_cents: amount.nullish(),
  product_quantity_prices: z.array(z.object({
    quantity: z.int().min(2).max(20), total_price_cents: amount, active: z.boolean(),
  })).optional(),
})

export const candidateSchema = statusFields.extend(offerFields.partial().shape)
export const productSchema = statusFields.extend(offerFields.shape).extend({
  name: z.string(), code: z.string(), image_path: z.string().nullable(),
  categories: visibility.extend({ name: z.string() }).nullable(),
  featured: z.boolean(), category_id: z.uuid(), sort_order: z.number().int(),
})

export type Candidate = z.infer<typeof candidateSchema>
type StatusFields = z.infer<typeof statusFields>

export function stockDepleted(row: StatusFields, policy: InventoryPolicy) {
  const stock = Array.isArray(row.inventory_balances) ? row.inventory_balances[0] : row.inventory_balances
  return policy === 'tracked' && !!stock && stock.on_hand <= stock.reserved
}

export function saleStatus(row: StatusFields, policy: InventoryPolicy) {
  if (!row.active) return 'Oculto'
  if (!row.categories || row.categories.deleted_at || row.categories.active === false) return 'Categoría oculta'
  if (row.product_families?.active === false) return 'Ficha oculta'
  if (!row.available) return 'No disponible'
  if (policy === 'paused') return 'Inventario pausado'
  if (policy === 'counting') return 'Inventario en recuento'
  return stockDepleted(row, policy) ? 'Sin stock' : 'Disponible'
}

export function productPricing(row: Candidate) {
  const minimum = row.quantity_threshold_minimum
  const unit = row.quantity_threshold_unit_price_cents
  return {
    basePriceCents: row.base_price_cents ?? 0,
    promotionalPriceCents: row.promotional_price_cents ?? null,
    promotionStartsAt: row.promotion_starts_at ?? null,
    promotionEndsAt: row.promotion_ends_at ?? null,
    quantityThreshold: minimum != null && unit != null ? { minimumQuantity: minimum, unitPriceCents: unit } : null,
    quantityPrices: (row.product_quantity_prices ?? []).filter(rule => rule.active)
      .map(rule => ({ quantity: rule.quantity, totalPriceCents: rule.total_price_cents })),
  }
}

// The database has already applied tenant, search, category and the SKU photo predicate.
export function matchesProduct(row: Candidate, filters: ProductFilters, policy: InventoryPolicy, now: Date) {
  if (filters.noPhoto && row.product_families?.image_path) return false
  if (filters.noStock && !stockDepleted(row, policy)) return false
  if (filters.availability !== 'all' && (saleStatus(row, policy) === 'Disponible') !== (filters.availability === 'available')) return false
  return !filters.offer || hasShelfSignOffer(productPricing(row), now)
}
