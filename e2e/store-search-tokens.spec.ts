import { expect, test } from '@playwright/test'
import { routePublicCatalog } from './public-catalog-fixture'

const id = (number: number) => `74000000-0000-4000-8000-${String(number).padStart(12, '0')}`
const slug = 'almacen-busqueda-completa'
const produce = id(3)
const pantry = id(4)
const barcode = '7798079670059'
const separatedTerms = 'FRANCISCO 950g tomate PURE'
const commonTerms = 'BRAVO pack RIO'

function product(number: number, name: string, code: string, categoryId: string) {
  return {
    id: id(number), name, code, categoryId, description: '', basePriceCents: 100_000,
    promotionalPriceCents: null, promotionStartsAt: null, promotionEndsAt: null, imagePath: null,
    available: true, featured: false, sortOrder: number, quantityPrices: [], quantityThreshold: null,
    optionGroups: [], family: null, variantAttributes: {},
  }
}

const sauce = product(1001, 'Puré de tomate Don Francisco Botella 950g', barcode, produce)
const pack = product(1002, 'Pack mixto', `PACK-${barcode}`, produce)
const pantryProducts = Array.from({ length: 520 }, (_, index) => (
  product(100 + index, `Pack de cereal Río Bravo ${index + 1}`, `RBC-${index + 1}`, pantry)
))
const restaurant = {
  id: id(1), slug, name: 'Almacén de prueba', tradeName: 'Almacén de prueba',
  description: '', whatsappPhone: '+5493492123456', address: '', city: 'Rafaela',
  timezone: 'America/Argentina/Cordoba', currencyCode: 'ARS', locale: 'es-AR',
  logoPath: null, coverPath: null, primaryColor: '#4338ca', secondaryColor: '#e0e7ff',
  deliveryEnabled: true, pickupEnabled: true, minimumOrderCents: 0, defaultPreparationMinutes: 30,
  isOpen: true, acceptsOrders: true, nextOpeningAt: null, channel: 'store',
  storeCheckoutWhatsappEnabled: true, storeCheckoutOnlineEnabled: false,
}
const catalog = {
  restaurant,
  categories: [
    { id: pantry, name: 'Almacén', slug: 'almacen', description: '', imagePath: null, sortOrder: 0, products: pantryProducts },
    { id: produce, name: 'Conservas', slug: 'conservas', description: '', imagePath: null, sortOrder: 1, products: [sauce, pack] },
  ],
  businessHours: [], specialHours: [], deliveryZones: [], paymentMethods: [],
}

test.describe('store token searches', () => {
  test.skip(Boolean(process.env.E2E_BASE_URL) || process.env.E2E_LIVE === '1', 'This catalog is entirely mocked.')

  test('uses paginated server results beyond the loaded products and retains category while editing search', async ({ page }) => {
    await routePublicCatalog(page, catalog, slug, 'store')
    const filteredRequests: Array<{ search: string; category: string | null; after: string | null }> = []
    await page.route('**/rest/v1/rpc/get_public_store_catalog_page', async route => {
      const request = route.request().postDataJSON() as {
        p_search: string | null; p_category_id: string | null; p_limit: number
        p_section: string; p_cursor: { afterGroupId: string } | null
      }
      const search = request.p_search
      if (!search) return route.fallback()
      const category = request.p_category_id
      const after = request.p_cursor?.afterGroupId ?? null
      filteredRequests.push({ search, category, after })
      const products = search === separatedTerms ? [sauce]
        : search === barcode ? [sauce, pack]
          : search === commonTerms ? pantryProducts : []
      const matching = products.filter(entry => !category || category === entry.categoryId)
      const start = after ? matching.findIndex(entry => entry.id === after) + 1 : 0
      const items = matching.slice(start, start + request.p_limit)
        .map(entry => ({ id: entry.id, categoryId: entry.categoryId, family: null, variants: [entry] }))
      const nextCursor = start + items.length < matching.length ? {
        revision: 1, validUntil: null, afterGroupId: items.at(-1)?.id,
        scope: { restaurantSlug: slug, section: request.p_section, categoryId: category, search: search.toLowerCase() },
      } : null
      return route.fulfill({ json: { revision: 1, serverNow: new Date().toISOString(), validUntil: null, items, nextCursor } })
    })

    await page.goto(`/t/${slug}?ver=productos`)
    const search = page.getByRole('textbox', { name: 'Buscar productos' })
    const cards = page.locator('.store-grid .store-product-card')
    await expect(cards.first()).toBeVisible()
    await expect(cards.getByRole('heading', { name: sauce.name })).toHaveCount(0)
    await search.fill(separatedTerms)
    await expect(cards.getByRole('heading', { name: sauce.name })).toBeVisible()
    expect(filteredRequests).toContainEqual({ search: separatedTerms, category: null, after: null })

    await search.fill(barcode)
    await expect(cards).toHaveCount(2)
    await expect(cards.first().getByRole('heading')).toHaveText(sauce.name)
    await expect(cards.last().getByRole('heading')).toHaveText(pack.name)

    const categories = page.getByRole('navigation', { name: 'Filtrar por categoría' })
    await categories.getByRole('button', { name: 'Almacén', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'No encontramos productos' })).toBeVisible()
    await expect(page.getByText('Probá con menos palabras, con la marca o con el código del producto.')).toBeVisible()
    await page.getByRole('button', { name: 'Borrar búsqueda', exact: true }).click()
    await expect(search).toHaveValue('')
    await expect(categories.getByRole('button', { name: 'Almacén', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(cards.first()).toBeVisible()

    await search.fill(commonTerms)
    await expect.poll(() => filteredRequests.some(request => request.search === commonTerms && request.category === pantry)).toBe(true)
    await expect(cards).toHaveCount(12)
    const loadMore = page.getByRole('button', { name: 'Ver más productos' })
    await loadMore.click()
    await expect(cards).toHaveCount(24)
    await loadMore.click()
    await expect(cards).toHaveCount(48)
    expect(filteredRequests).toContainEqual({ search: commonTerms, category: pantry, after: pantryProducts[23]?.id })
  })
})
