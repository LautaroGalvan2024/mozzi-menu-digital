import { expect, test, type Page } from '@playwright/test'
import { routePublicCatalog } from './public-catalog-fixture'

const app = 'https://www.mozzi-comercio.online'
const productionSmoke = process.env.E2E_REORDER_PRODUCTION === '1'
if (productionSmoke && (process.env.E2E_BASE_URL !== app || process.env.E2E_LIVE === '1')) {
  throw new Error('Use only the canonical frontend and synthetic backend with this smoke test.')
}
test.skip(!productionSmoke && (Boolean(process.env.E2E_BASE_URL) || process.env.E2E_LIVE === '1'), 'Synthetic orders only.')

const id = (suffix: number) => `9c000000-0000-4000-8000-${String(suffix).padStart(12, '0')}`
const slug = 'recompra-fixture'
const actionId = id(1)
const categoryId = id(2)
const oliveId = id(3)
const missingId = id(4)
const otherId = id(5)
const orderToken = 'z'.repeat(43)
const optionId = id(8)
const cartKey = `mozzi:cart:store:${slug}`
const product = (productId: string, name: string, price: number) => ({
  id: productId, categoryId, code: productId.slice(-4), name, description: '', basePriceCents: price,
  promotionalPriceCents: null, promotionStartsAt: null, promotionEndsAt: null, imagePath: null,
  available: true, featured: false, sortOrder: 0, quantityPrices: [], optionGroups: [],
})
const originalDraft = [{
  key: id(6), productId: otherId, productName: 'Yerba del carrito', productImagePath: null,
  quantity: 1, notes: 'La nota del carrito actual', unitPriceCents: 80000, quantityPrices: [],
  quantityThreshold: null, selectedOptions: [],
}]

async function mockOrder(page: Page, enabled: boolean, repriceOnReview = false) {
  const requests: Record<string, unknown>[] = []
  const unwanted: string[] = []
  const expiresAt = new Date(Date.now() + 20 * 60_000).toISOString()
  const olive = {
    ...product(oliveId, 'Aceite oliva de muestra', 150000),
    quantityThreshold: { minimumQuantity: 2, unitPriceCents: 125000 },
    optionGroups: [{
      id: id(7), name: 'Envase', required: true, minSelect: 1, maxSelect: 1, sortOrder: 0,
      options: [{ id: optionId, name: 'Vidrio', description: '', priceDeltaCents: 1000, sortOrder: 0 }],
    }],
  }
  const catalog = {
    restaurant: {
      id: id(9), name: 'Comercio de prueba', tradeName: 'Comercio de prueba', slug, description: '',
      whatsappPhone: '+5491111111111', address: '', city: '', timezone: 'America/Argentina/Cordoba',
      currencyCode: 'ARS', locale: 'es-AR', logoPath: null, coverPath: null, primaryColor: '#135347',
      secondaryColor: '#e1f5ed', deliveryEnabled: false, pickupEnabled: true, minimumOrderCents: 300000,
      defaultPreparationMinutes: 30, isOpen: true, acceptsOrders: true, nextOpeningAt: null,
      channel: 'store', storeCheckoutWhatsappEnabled: true,
    },
    categories: [{
      id: categoryId, name: 'Almacén', slug: 'almacen', description: '', imagePath: null, sortOrder: 0,
      products: [olive, product(otherId, 'Yerba del carrito', 80000)],
    }],
    businessHours: [], specialHours: [], deliveryZones: [], paymentMethods: [],
  }
  if (productionSmoke) {
    await page.context().route('**/*', async route => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin === app && request.method() === 'GET' && (
        url.pathname.startsWith(`/t/${slug}`) || ['/assets/', '/brand/', '/fonts/'].some(prefix => url.pathname.startsWith(prefix)) ||
        ['/favicon.png', '/icons.svg'].includes(url.pathname)
      )) return route.fulfill({ response: await route.fetch({ maxRedirects: 0 }) })
      unwanted.push(`${request.method()} ${url.origin}${url.pathname}`)
      return route.abort()
    })
    await page.context().routeWebSocket('**/*', socket => socket.close())
  }
  await page.addInitScript(values => {
    if (sessionStorage.getItem('repeat-fixture-initialized')) return
    sessionStorage.setItem('repeat-fixture-initialized', 'true')
    localStorage.setItem(values.cartKey, JSON.stringify(values.originalDraft))
    localStorage.setItem(`mozzi:cart:${values.slug}`, JSON.stringify(values.originalDraft))
    localStorage.setItem(`mozzi:order-confirmation:store:${values.slug}`, JSON.stringify({
      actionId: values.actionId, token: values.orderToken, expiresAt: values.expiresAt,
    }))
  }, { actionId, orderToken, expiresAt, slug, cartKey, originalDraft })
  await routePublicCatalog(page, catalog, slug, 'store')
  await page.route('**/rest/v1/rpc/get_store_repeat_enabled', async route => {
    expect(route.request().postDataJSON()).toEqual({ p_restaurant_slug: slug })
    return route.fulfill({ json: enabled })
  })
  let quotes = 0
  await page.route('**/functions/v1/**', async route => {
    const name = new URL(route.request().url()).pathname.split('/').at(-1)
    if (name !== 'recover-order') {
      unwanted.push(name ?? 'unknown')
      return route.abort()
    }
    const body = route.request().postDataJSON()
    requests.push(body)
    expect(body.actionId).toBe(actionId)
    expect(body.recoveryToken).toBe(orderToken)
    if (!body.repeatStoreSlug) {
      return route.fulfill({ json: {
        order: { actionId, displayNumber: 'QA-1', status: 'accepted', totalCents: 440000, currencyCode: 'ARS', createdAt: new Date().toISOString() },
        whatsapp: { url: 'https://wa.me/5491111111111?text=fixture', message: 'Dato ficticio privado del pedido anterior', phone: '5491111111111' },
        clientEventToken: null, recoveryToken: orderToken, recoveryExpiresAt: expiresAt,
      } })
    }
    expect(body.repeatStoreSlug).toBe(slug)
    quotes++
    if (repriceOnReview && quotes >= 3) olive.quantityThreshold.unitPriceCents = 129000
    return route.fulfill({ json: {
      actionId, serverNow: new Date().toISOString(), currencyCode: 'ARS', locale: 'es-AR', minimumOrderCents: 300000,
      stockCaps: [{ productId: oliveId, quantity: 2 }],
      items: [
        { productId: oliveId, name: 'Aceite oliva de muestra', quantity: 3, lineTotalCents: 360000, optionIds: [optionId] },
        { productId: missingId, name: 'Producto discontinuado', quantity: 1, lineTotalCents: 80000, optionIds: [] },
      ],
    } })
  })
  return { requests, unwanted }
}

test('reviews a prior accessible order without touching the old cart until confirmation', async ({ page }) => {
  const { requests, unwanted } = await mockOrder(page, true, true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`/t/${slug}/pedido-generado`)
  await expect(page.getByRole('heading', { name: 'QA-1' })).toBeVisible()
  await page.getByRole('button', { name: 'Repetir pedido', exact: true }).click()
  const review = page.getByRole('region', { name: 'Repetir pedido' })
  await expect(review.getByText(/Antes: 3 unidades/)).toBeVisible()
  await expect(review).toContainText('se incluyen 2 de 3 unidades')
  await expect(review).toContainText('Producto discontinuado')
  await expect(review).toContainText('El mínimo actual es')
  await expect(review).toContainText('Vidrio')
  await expect(review).not.toContainText('Dato ficticio privado')
  const readCart = () => page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? '[]'), cartKey)
  expect(await readCart()).toEqual(originalDraft)
  await review.getByRole('button', { name: 'Cancelar' }).click()
  expect(await readCart()).toEqual(originalDraft)
  await page.getByRole('button', { name: 'Repetir pedido', exact: true }).click()
  await expect(review.getByRole('button', { name: 'Reemplazar carrito' })).toBeEnabled()
  await review.getByRole('button', { name: 'Reemplazar carrito' }).click()
  await expect(review.getByRole('status')).toContainText('Actualizamos la revisión')
  expect(await readCart()).toEqual(originalDraft)
  await review.getByRole('button', { name: 'Reemplazar carrito' }).click()
  await expect(page.getByRole('heading', { name: 'Tu carrito' })).toBeVisible()
  await expect(page.getByRole('article', { name: 'Aceite oliva de muestra' })).toBeVisible()
  await expect.poll(readCart).toEqual([expect.objectContaining({
    productId: oliveId, quantity: 2, notes: '', selectedOptions: [expect.objectContaining({ id: optionId })],
    quantityThreshold: { minimumQuantity: 2, unitPriceCents: 129000 },
  })])
  const menuCart = await page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? '[]'), `mozzi:cart:${slug}`)
  expect(menuCart).toEqual(originalDraft)
  await page.reload()
  await expect(page.getByRole('article', { name: 'Aceite oliva de muestra' })).toBeVisible()
  await page.getByRole('button', { name: 'Restar Aceite oliva de muestra' }).click()
  await expect.poll(readCart).toEqual([expect.objectContaining({ quantity: 1 })])
  expect(requests.filter(body => body.repeatStoreSlug === slug)).toHaveLength(4)
  expect(unwanted).toEqual([])
})

test('keeps the storefront confirmation unchanged while the pilot is off', async ({ page }) => {
  const { requests, unwanted } = await mockOrder(page, false)
  await page.goto(`/t/${slug}/pedido-generado`)
  await expect(page.getByRole('heading', { name: 'QA-1' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Repetir pedido', exact: true })).toHaveCount(0)
  expect(requests.some(body => body.repeatStoreSlug)).toBe(false)
  expect(unwanted).toEqual([])
})
