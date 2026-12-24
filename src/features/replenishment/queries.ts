import { z } from 'zod'
import type { CartLine, PublicCatalogMeta, PublicProduct } from '../../types/domain'
import { accountCall } from '../account/client'
import { MAX_ORDER_LINES, MAX_ORDER_UNITS } from '../cart/cartOrderLimits'
import { sourceSchema } from '../checkout/repeat-order'
import { fetchPublicCatalogMeta, fetchPublicProductsByIds } from '../public-menu/api'
import { fromCartLine, inputSchema, listItemKey, MAX_LIST_ITEMS, storedItemsSchema, type ListItem } from './items'
import type { Review } from './review'

const PRODUCT_BATCH = 100 // get_public_products_by_ids rejects larger requests.
const capSchema = sourceSchema.shape.stockCaps.element.extend({
  quantity: z.number().int().min(0).max(MAX_ORDER_UNITS),
})
const listSchema = sourceSchema.omit({ actionId: true }).extend({
  version: z.number().int().nonnegative(),
  catalogRevision: z.number().int().nonnegative(),
  reviewValid: z.boolean().optional(),
  stockCaps: z.array(capSchema).max(MAX_LIST_ITEMS + MAX_ORDER_LINES),
  items: storedItemsSchema,
})

export type ListSource = z.infer<typeof listSchema>
export interface ListSnapshot {
  source: ListSource
  meta: PublicCatalogMeta
  products: PublicProduct[]
  /** Client anchor before requesting the server timestamp, as in the storefront. */
  receivedAt: number
}

export type ListEdit = { version: number; requestId: string; items: ListItem[] }
export type ListAccount = { slug: string; token: string }

export function nextPromotionChange(products: readonly PublicProduct[], after: number) {
  let next = Infinity
  for (const product of products) {
    if (product.promotionalPriceCents === null) continue
    for (const boundary of [product.promotionStartsAt, product.promotionEndsAt]) {
      if (!boundary) continue
      const time = Date.parse(boundary)
      if (time > after) next = Math.min(time, next)
    }
  }
  return next
}

async function loadProducts(slug: string, ids: string[]) {
  const requests = []
  for (let index = 0; index < ids.length; index += PRODUCT_BATCH) {
    requests.push(fetchPublicProductsByIds(slug, ids.slice(index, index + PRODUCT_BATCH), 'store'))
  }
  return Promise.all(requests)
}

function reviewRequest({ plan, version }: Review) {
  const additions = new Set(plan.rows.filter(row => row.added > 0).map(row => row.key))
  const lines = plan.lines.map(line => {
    const item = fromCartLine(line)
    // A line with personal instructions stays separate in the local cart.
    // The server receives the same pricing scopes, never the actual notes.
    return { ...item, fromList: !line.notes.trim() && additions.has(listItemKey(item)) }
  })
  return { version, lines, subtotalCents: plan.subtotal }
}

/** Read stock and account state together. Include existing lines even if they
 * aren't on this week's list. An oversize cart stays editable on its own page.
 * No protected response or session token ever enters a shared query cache.
 */
export async function loadSnapshot(
  account: ListAccount,
  basket: readonly CartLine[],
  edit?: ListEdit,
  review?: Review,
): Promise<ListSnapshot> {
  const { slug, token } = account
  const cartProductIds = basket.length > MAX_ORDER_LINES ? [] : [...new Set(basket.map(line => line.productId))]
  const read = { action: 'getList', cartProductIds, ...(review ? { review: reviewRequest(review) } : {}) }
  let payload
  if (edit) {
    const parsed = inputSchema.safeParse(edit.items)
    if (!parsed.success) throw new Error(`Revisá las opciones y cantidades. La lista admite hasta ${MAX_LIST_ITEMS} productos sin repetir.`)
    payload = { action: 'saveList', version: edit.version, requestId: edit.requestId, items: parsed.data, cartProductIds }
  }
  // A catalog change between RPCs invalidates the whole snapshot. Retry one
  // read, never replay a write with fresh state or a new idempotency key.
  for (let attempt = 0; attempt < 2; attempt++) {
    const receivedAt = Date.now()
    const source = await accountCall(slug, payload ?? read, listSchema, token)
    payload = undefined
    const ids = [...new Set([...source.items.map(item => item.productId), ...cartProductIds])]
    const [meta, batches] = await Promise.all([
      fetchPublicCatalogMeta(slug, 'store'),
      loadProducts(slug, ids),
    ])
    if (meta.restaurant.slug !== slug || (meta.restaurant.channel && meta.restaurant.channel !== 'store')) {
      throw new Error('No pudimos verificar la tienda de tu lista.')
    }
    if (meta.revision !== source.catalogRevision || batches.some(batch => batch.revision !== source.catalogRevision)) continue
    const products = batches.flatMap(batch => batch.products)
    // Scheduled promotions can change without advancing the catalog revision.
    // Never accept a quote that crossed either edge of a window in transit.
    const start = Date.parse(source.serverNow)
    const validFor = nextPromotionChange(products, start) - start
    if (Date.now() - receivedAt >= validFor) continue
    return { source, meta, products, receivedAt }
  }
  throw new Error('El catálogo cambió mientras consultábamos tu lista. Volvé a actualizarla.')
}
