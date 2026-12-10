import { z } from 'zod'
import { supabase } from '../../lib/supabase/client'
import type { ShelfSignProduct } from './shelf-sign-pricing'

const CATALOG_PAGE_SIZE = 500
const ID_BATCH_SIZE = 40
const catalogError = 'No se pudieron cargar los productos para góndola. Volvé a intentar.'
const missingProductError = 'Uno o más productos seleccionados ya no están disponibles en este comercio. Revisá la selección e intentá de nuevo.'
const productFields = 'id,name,code,image_path,base_price_cents,promotional_price_cents,promotion_starts_at,promotion_ends_at,quantity_threshold_minimum,quantity_threshold_unit_price_cents,family_id,variant_attributes,product_quantity_prices(quantity,total_price_cents)'

const money = z.union([z.number(), z.string().regex(/^\d+$/)]).transform(Number).pipe(z.int().nonnegative())
const productRows = z.array(z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  image_path: z.string().nullable(),
  base_price_cents: money,
  promotional_price_cents: money.nullable(),
  promotion_starts_at: z.string().nullable(),
  promotion_ends_at: z.string().nullable(),
  family_id: z.uuid().nullable(),
  variant_attributes: z.record(z.string(), z.string()),
  quantity_threshold_minimum: z.int().min(2).max(100).nullable(),
  quantity_threshold_unit_price_cents: money.nullable(),
  product_quantity_prices: z.array(z.object({
    quantity: z.int().min(2).max(20),
    total_price_cents: money,
  })),
}))

const familyRows = z.array(z.object({
  id: z.uuid(),
  name: z.string(),
  image_path: z.string().nullable(),
  axes: z.array(z.string()),
}))

type ProductRow = z.infer<typeof productRows>[number]
type FamilyRow = z.infer<typeof familyRows>[number]

function productQuery(restaurantId: string, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const request = supabase.from('products').select(productFields)
    .eq('restaurant_id', restaurantId)
    .is('deleted_at', null)
    .eq('product_quantity_prices.active', true)
  return signal ? request.abortSignal(signal) : request
}

function toProduct(row: ProductRow, family: FamilyRow | undefined): ShelfSignProduct {
  const variants = family?.axes.flatMap(axis => {
    const value = row.variant_attributes[axis]
    return value ? [`${axis}: ${value}`] : []
  }) ?? []

  return {
    id: row.id,
    name: family && variants.length ? `${family.name} · ${variants.join(' · ')}` : row.name,
    code: row.code,
    imagePath: row.image_path ?? family?.image_path ?? null,
    basePriceCents: row.base_price_cents,
    promotionalPriceCents: row.promotional_price_cents,
    promotionStartsAt: row.promotion_starts_at,
    promotionEndsAt: row.promotion_ends_at,
    quantityPrices: row.product_quantity_prices.map(rule => ({
      quantity: rule.quantity,
      totalPriceCents: rule.total_price_cents,
    })).sort((a, b) => a.quantity - b.quantity),
    quantityThreshold: row.quantity_threshold_minimum !== null && row.quantity_threshold_unit_price_cents !== null
      ? { minimumQuantity: row.quantity_threshold_minimum, unitPriceCents: row.quantity_threshold_unit_price_cents }
      : null,
  }
}

async function withFamilyPresentation(restaurantId: string, products: ProductRow[], signal?: AbortSignal) {
  const ids = [...new Set(products.flatMap(row => row.family_id ? [row.family_id] : []))]
  const families = new Map<string, FamilyRow>()
  for (let start = 0; start < ids.length; start += ID_BATCH_SIZE) {
    signal?.throwIfAborted()
    const request = supabase.from('product_families').select('id,name,image_path,axes')
      .eq('restaurant_id', restaurantId).in('id', ids.slice(start, start + ID_BATCH_SIZE))
    const { data, error } = await (signal ? request.abortSignal(signal) : request)
    signal?.throwIfAborted()
    const parsed = familyRows.safeParse(data)
    if (error || !parsed.success) throw new Error(catalogError)
    for (const family of parsed.data) families.set(family.id, family)
  }
  return products.map(row => toProduct(row, row.family_id ? families.get(row.family_id) : undefined))
}

export async function loadShelfSignCatalog(restaurantId: string, signal?: AbortSignal): Promise<ShelfSignProduct[]> {
  const products: ProductRow[] = []
  let cursor: string | undefined
  for (;;) {
    const request = productQuery(restaurantId, signal).order('id').limit(CATALOG_PAGE_SIZE)
    const { data, error } = await (cursor ? request.gt('id', cursor) : request)
    signal?.throwIfAborted()
    const parsed = productRows.safeParse(data)
    if (error || !parsed.success) throw new Error(catalogError)
    if (!parsed.data.length) break

    // The server can cap pages below the requested limit. Read until an empty page.
    for (const row of parsed.data) {
      if (cursor && row.id <= cursor) throw new Error(catalogError)
      products.push(row)
      cursor = row.id
    }
  }
  return withFamilyPresentation(restaurantId, products, signal)
}

export async function loadShelfSignProducts(restaurantId: string, ids: readonly string[], signal?: AbortSignal): Promise<ShelfSignProduct[]> {
  const requested = [...new Set(ids)]
  const products = new Map<string, ProductRow>()
  for (let start = 0; start < requested.length; start += ID_BATCH_SIZE) {
    const batch = requested.slice(start, start + ID_BATCH_SIZE)
    const { data, error } = await productQuery(restaurantId, signal).in('id', batch)
    signal?.throwIfAborted()
    const parsed = productRows.safeParse(data)
    if (error || !parsed.success) throw new Error(catalogError)
    for (const row of parsed.data) products.set(row.id, row)
  }

  const ordered = requested.map(id => {
    const row = products.get(id)
    if (!row) throw new Error(missingProductError)
    return row
  })
  return withFamilyPresentation(restaurantId, ordered, signal)
}
