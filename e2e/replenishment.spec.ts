import { expect, test, type Page } from '@playwright/test'
import { routePublicCatalog } from './public-catalog-fixture'

test.skip(Boolean(process.env.E2E_BASE_URL) || process.env.E2E_LIVE === '1', 'Tienda y correo simulados en localhost.')

const id = (n: number) => '8d000000-0000-4000-8000-' + String(n).padStart(12, '0')
const slug = 'mayorista-qa'
const shop = '/t/' + slug
const cartKey = 'mozzi:cart:store:' + slug
const product = {
  id: id(1), categoryId: id(2), name: 'Arroz', code: 'AR1', description: '', imagePath: null,
  basePriceCents: 120000, promotionalPriceCents: null, promotionStartsAt: null, promotionEndsAt: null,
  quantityThreshold: { minimumQuantity: 6, unitPriceCents: 100000 }, available: true, featured: false,
  quantityPrices: [], optionGroups: [], sortOrder: 0,
}

interface BasketFixture {
  size?: number
  extraProducts?: number
  maxOrderUnits?: number
}

async function fixture(page: Page, { size = 1, extraProducts = 0, maxOrderUnits }: BasketFixture = {}) {
  let active = true
  let expired = false
  const token = 'b'.repeat(43)
  const profile = { id: id(3), email: 'demo@example.invalid', firstName: 'Ana', lastName: 'Prueba' }
  const calls: string[] = []
  const products = Array.from({ length: size + extraProducts }, (_, i) => i === 0 ? product
    : { ...product, id: id(100 + i), name: 'Producto ' + i, code: 'ART' + i, quantityThreshold: null })
  const items = products.slice(0, size).map((row, i) => ({
    productId: row.id, name: row.name, quantity: size === 1 ? 2 : i === 25 ? 1 : 4,
    lineTotalCents: 240000, optionIds: [],
  }))
  const cart = (extraProducts ? products.slice(size) : [product]).map((row, index) => ({
    key: id(10000 + index), productId: row.id, productName: row.name, quantity: extraProducts ? 1 : 4, productImagePath: null,
    notes: '', unitPriceCents: row.basePriceCents, quantityPrices: [], quantityThreshold: row.quantityThreshold, selectedOptions: [],
  }))
  await page.addInitScript(({ key, lines }) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(lines))
  }, { key: cartKey, lines: cart })
  await routePublicCatalog(page, {
    restaurant: {
      id: id(5), slug, name: 'Mayorista QA', tradeName: 'Mayorista QA', description: '',
      whatsappPhone: '+12025550110', address: '', city: '', timezone: 'America/Argentina/Cordoba',
      currencyCode: 'ARS', locale: 'es-AR', logoPath: null, coverPath: null, primaryColor: '#135347',
      secondaryColor: '#e1f5ed', deliveryEnabled: false, pickupEnabled: true, minimumOrderCents: 0,
      defaultPreparationMinutes: 30, isOpen: true, acceptsOrders: true, nextOpeningAt: null,
      channel: 'store', storeCheckoutWhatsappEnabled: true, maxOrderUnits,
    },
    categories: [{ id: product.categoryId, name: 'Almacén', slug: 'almacen', description: '', imagePath: null, sortOrder: 0, products }],
    businessHours: [], specialHours: [], deliveryZones: [], paymentMethods: [],
  }, slug, 'store')
  await page.route('**/rest/v1/rpc/get_store_account_enabled', route => route.fulfill({ json: true }))
  await page.route('**/rest/v1/rpc/get_store_replenishment_enabled', route => {
    expect(route.request().postDataJSON()).toEqual({ p_restaurant_slug: slug })
    return route.fulfill({ json: active })
  })
  await page.route('**/functions/v1/**', route => {
    expect(route.request().url()).toMatch(/\/store-account$/)
    const body = route.request().postDataJSON()
    calls.push(body.action)
    expect(body.slug).toBe(slug)
    if (body.action === 'send') return route.fulfill({ json: { sent: true } })
    if (body.action === 'verify') {
      expired = false
      return route.fulfill({ json: { profile, sessionToken: token, expiresAt: new Date(Date.now() + 3600000).toISOString() } })
    }
    expect(body.sessionToken).toBe(token)
    if (body.action === 'history') return route.fulfill({ json: { orders: [], habits: [], hasMore: false } })
    if (body.action === 'me') return route.fulfill({ json: { profile } })
    expect(body.action).toBe('getList')
    expect(active).toBe(true)
    if (expired) return route.fulfill({ status: 401, json: { error: { code: 'STORE_SESSION_INVALID' } } })
    if (body.review && extraProducts) {
      expect(body.cartProductIds).toEqual(cart.map(line => line.productId))
      expect(body.review).toEqual({
        version: 1, subtotalCents: (extraProducts + 1) * product.basePriceCents,
        lines: [
          ...cart.map(line => ({ productId: line.productId, quantity: 1, optionIds: [], fromList: false })),
          { productId: product.id, quantity: 1, optionIds: [], fromList: true },
        ],
      })
    } else if (body.review) expect(body.review).toEqual({
      version: 1, subtotalCents: 600000, lines: [{ productId: product.id, quantity: 6, optionIds: [], fromList: true }],
    })
    return route.fulfill({ json: {
      ...(body.review ? { reviewValid: true } : {}),
      serverNow: '2026-12-20T15:00:00Z', minimumOrderCents: 0, currencyCode: 'ARS', locale: 'es-AR',
      version: 1, catalogRevision: 1, maxOrderUnits, stockCaps: size === 1 ? [{ productId: product.id, quantity: 10 }] : [], items,
    } })
  })
  return {
    calls, expire: () => { expired = true },
    login: async () => {
      await page.getByLabel('Correo electrónico', { exact: true }).fill(profile.email)
      await page.getByRole('button', { name: 'Enviar código por correo' }).click()
      await page.getByLabel('Código de verificación').fill('123456')
      await page.getByRole('button', { name: 'Verificar código' }).click()
    },
    toggle: async (enabled: boolean) => {
      active = enabled
      await page.evaluate(store => {
        const channel = new BroadcastChannel('mozzi:buyer-features')
        channel.postMessage(store)
        channel.close()
      }, slug)
    },
    readCart: () => page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? '[]'), cartKey),
  }
}

test('móvil · entra desde tienda, recupera sesión y completa 4 hasta 6 sin duplicar al volver', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const shopData = await fixture(page)
  await page.goto(shop)
  await page.getByRole('link', { name: 'Mi lista', exact: true }).click()
  await shopData.login()
  const choose = page.getByRole('checkbox', { name: 'Elegir Arroz' })
  await expect(choose).not.toBeChecked()
  await choose.check()
  const target = page.getByLabel('Cantidad de Arroz', { exact: true })
  await target.fill('6')
  await target.blur()
  await expect(page.getByText('4 en carrito · sumás 2')).toBeVisible()
  shopData.expire()
  const preview = page.getByRole('button', { name: 'Revisar carrito' })
  await preview.click()
  await expect(page.getByText(/Tu sesión venció/).first()).toBeVisible()
  await shopData.login()
  await expect(choose).toBeChecked()
  await expect(target).toHaveValue('6')
  await preview.click()
  await expect(page.getByText('4 en carrito + 2 = 6')).toBeVisible()
  expect((await shopData.readCart())[0].quantity).toBe(4)
  await page.getByRole('button', { name: 'Agregar 2 unidades al carrito' }).click()
  await expect(page).toHaveURL(new RegExp(shop + '/carrito$'))
  await page.goBack()
  await choose.check()
  await expect(page.getByText('Ya tenés 6 en carrito')).toBeVisible()
  await expect(preview).toBeDisabled()
  expect(await shopData.readCart()).toEqual([expect.objectContaining({ productId: product.id, quantity: 6 })])
  expect(shopData.calls).not.toContain('saveList')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('actualiza el acceso con la tienda abierta y conserva la sesión de Mis pedidos', async ({ page }) => {
  const data = await fixture(page)
  await page.goto(shop + '/mi-lista')
  await data.login()
  const heading = page.getByRole('heading', { name: 'Mi lista de reposición' })
  await expect(heading).toBeVisible()
  await data.toggle(false)
  await expect(page).toHaveURL(new RegExp(shop + '$'))
  await expect(page.getByRole('link', { name: 'Mis pedidos' })).toBeVisible()
  const link = page.getByRole('link', { name: 'Mi lista', exact: true })
  await expect(link).toHaveCount(0)
  const reads = data.calls.filter(name => name === 'getList').length
  await page.goto(shop + '/mi-lista')
  await expect(page).toHaveURL(new RegExp(shop + '$'))
  expect(data.calls.filter(name => name === 'getList')).toHaveLength(reads)
  await data.toggle(true)
  await link.click()
  await expect(heading).toBeVisible()
  expect(data.calls.filter(name => name === 'verify')).toHaveLength(1)
})

test('ficha accesible desde el enlace directo a la lista en pantalla angosta y oscura', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 760 })
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  const data = await fixture(page)
  await page.goto(shop + '/mi-lista')
  await data.login()
  await page.getByRole('button', { name: 'Editar lista' }).click()
  await page.getByRole('button', { name: /Buscar productos/ }).click()
  await page.getByRole('button', { name: /Arroz/ }).filter({ hasText: 'Arroz' }).first().click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  const add = dialog.getByRole('button', { name: /Agregar a la lista/ })
  await expect(add).toBeInViewport({ ratio: 1 })
  await expect(dialog.getByLabel('Cantidad de Arroz')).toBeInViewport({ ratio: 1 })
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  expect((await data.readCart())[0].quantity).toBe(4)
})

test('el límite predeterminado permite conservar los 26 renglones al corregir de 101 a 100 unidades', async ({ page }) => {
  const data = await fixture(page, { size: 26 })
  await page.goto(shop + '/mi-lista')
  await data.login()
  await page.getByRole('button', { name: 'Marcar categoría' }).click()
  await expect(page.getByText('101 de 100 unidades')).toBeVisible()
  await expect(page.getByText('Sobra 1 unidad. Tu carrito sigue igual.')).toBeVisible()
  await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(26)
  expect((await data.readCart())[0].quantity).toBe(4)
  await page.getByRole('button', { name: 'Restar · Cantidad de Producto 24', exact: true }).click()
  await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(26)
  await page.getByRole('button', { name: 'Revisar carrito' }).click()
  await expect(page.getByRole('button', { name: 'Agregar 96 unidades al carrito' })).toBeEnabled()
  expect((await data.readCart())[0].quantity).toBe(4)
})

test('móvil · conserva 899 referencias, revisa la unidad 900 y evita volver a agregarla', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const data = await fixture(page, { extraProducts: 899, maxOrderUnits: 900 })
  const batches: number[] = []
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/rpc/get_public_products_by_ids')) {
      batches.push(request.postDataJSON().p_product_ids.length)
    }
  })
  await page.goto(shop + '/mi-lista')
  await data.login()
  const choose = page.getByRole('checkbox', { name: 'Elegir Arroz' })
  await choose.check()
  await expect(page.getByText('901 de 900 unidades')).toBeVisible()
  const original = await data.readCart()
  expect(original).toHaveLength(899)
  await page.getByRole('button', { name: 'Restar · Cantidad de Arroz' }).click()
  await page.getByRole('button', { name: 'Revisar carrito' }).click()
  await page.getByRole('button', { name: 'Agregar 1 unidad al carrito' }).click()
  await expect(page).toHaveURL(new RegExp(shop + '/carrito$'))
  const confirmed = await data.readCart()
  expect(confirmed).toHaveLength(900)
  expect(confirmed.slice(0, 899)).toEqual(original)
  expect(confirmed[899]).toMatchObject({ productId: product.id, quantity: 1 })
  await page.goBack()
  await page.getByRole('button', { name: 'Restar · Cantidad de Arroz' }).click()
  await expect(page.getByText('Ya tenés 1 en carrito')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Revisar carrito' })).toBeDisabled()
  expect(await data.readCart()).toEqual(confirmed)
  expect(batches.length).toBeGreaterThanOrEqual(9)
  expect(Math.max(...batches)).toBeLessThanOrEqual(100)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
