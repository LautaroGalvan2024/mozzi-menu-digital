import { expect, test, type Page } from '@playwright/test'
import { routePublicCatalog } from './public-catalog-fixture'

test.skip(Boolean(process.env.E2E_BASE_URL) || process.env.E2E_LIVE === '1', 'Sólo usa datos sintéticos en el servidor local.')
test.use({ viewport: { width: 390, height: 844 } })

const id = (n: number) => `8c000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const slug = 'almacen-prueba'
const cartKey = `mozzi:cart:store:${slug}`
const path = `/t/${slug}/mis-pedidos`
const email = 'ana@example.invalid'
const phone = '+5491111111111'
const product = {
  id: id(1), categoryId: id(2), name: 'Arroz', code: 'AR1', description: '', imagePath: null,
  basePriceCents: 120000, promotionalPriceCents: null, promotionStartsAt: null, promotionEndsAt: null,
  quantityThreshold: { minimumQuantity: 3, unitPriceCents: 100000 }, available: true, featured: false,
  quantityPrices: [], optionGroups: [], sortOrder: 0,
}
const second = { ...product, id: id(3), name: 'Aceite', code: 'AC2', quantityThreshold: null }
const original = [{
  key: id(4), productId: product.id, productName: product.name, quantity: 1, productImagePath: null, notes: '',
  unitPriceCents: product.basePriceCents, quantityPrices: [], quantityThreshold: product.quantityThreshold, selectedOptions: [],
}]
const byId = new Map([product, second].map(row => [row.id, row]))
type Item = { productId: string; quantity: number; optionIds: string[] }
function snapshot({ productId, quantity, optionIds }: Item) {
  const current = byId.get(productId)!
  return { productId, quantity, optionIds, name: current.name, lineTotalCents: current.basePriceCents * quantity }
}

async function fixture(page: Page, enabled: boolean) {
  const calls: string[] = []
  const unexpected: string[] = []
  const token = 'a'.repeat(43)
  const habits: Array<{ name: string; id: string; version: number; items: ReturnType<typeof snapshot>[] }> = []
  const order = {
    actionId: id(5), displayNumber: 'QA-1', createdAt: '2026-11-01T10:00:00Z', totalCents: 240000,
    currencyCode: 'ARS', locale: 'es-AR', status: 'completed',
    items: [snapshot({ productId: product.id, quantity: 2, optionIds: [] })],
  }
  await page.addInitScript(({ key, cart }) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(cart))
  }, { key: cartKey, cart: original })
  await routePublicCatalog(page, {
    restaurant: {
      id: id(6), slug, name: 'Almacén de prueba', tradeName: 'Almacén de prueba', description: '',
      whatsappPhone: phone, address: '', city: '', timezone: 'America/Argentina/Cordoba',
      currencyCode: 'ARS', locale: 'es-AR', logoPath: null, coverPath: null, primaryColor: '#135347',
      secondaryColor: '#e1f5ed', deliveryEnabled: false, pickupEnabled: true, minimumOrderCents: 300000,
      defaultPreparationMinutes: 30, isOpen: true, acceptsOrders: true, nextOpeningAt: null,
      channel: 'store', storeCheckoutWhatsappEnabled: true,
    },
    categories: [{ id: product.categoryId, name: 'Almacén', slug: 'almacen', description: '', imagePath: null, sortOrder: 0, products: [product, second] }],
    businessHours: [], specialHours: [], deliveryZones: [], paymentMethods: [],
  }, slug, 'store')
  await page.route('**/rest/v1/rpc/get_store_account_enabled', route => {
    expect(route.request().postDataJSON()).toEqual({ p_restaurant_slug: slug })
    return route.fulfill({ json: enabled })
  })
  await page.route('**/functions/v1/**', route => {
    const name = new URL(route.request().url()).pathname.split('/').at(-1)
    if (!enabled || name !== 'store-account') {
      unexpected.push(name ?? 'unknown')
      return route.abort()
    }
    const body = route.request().postDataJSON()
    calls.push(body.action)
    expect(body.slug).toBe(slug)
    if (body.action === 'send' || body.action === 'verify') {
      expect(body.email).toBe(email)
      expect(body).not.toHaveProperty('phone')
      if (body.action === 'send') return route.fulfill({ json: { sent: true } })
      expect(body.code).toBe('123456')
      return route.fulfill({ json: {
        sessionToken: token, expiresAt: new Date(Date.now() + 3600000).toISOString(),
        profile: { id: id(7), email, firstName: 'Ana', lastName: 'Prueba' },
      } })
    }
    expect(body.sessionToken).toBe(token)
    if (body.action === 'history') return route.fulfill({ json: { orders: [order], habits, hasMore: false } })
    if (body.action === 'saveHabit') {
      const habit = { name: body.name, id: body.id ?? id(8), version: (body.version ?? 0) + 1, items: body.items.map(snapshot) }
      if (body.id) {
        expect(body).not.toHaveProperty('createKey')
        expect(body.version).toBe(habits[0]?.version)
        habits[0] = habit
      } else {
        expect(body.createKey).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)
        expect(body).not.toHaveProperty('version')
        habits.push(habit)
      }
      return route.fulfill({ json: { ok: true } })
    }
    if (body.action === 'source') {
      expect(body.habitId).toBe(habits[0]?.id)
      expect(body.cartProductIds).toEqual([product.id])
      return route.fulfill({ json: {
        actionId: body.habitId, serverNow: '2026-12-13T10:00:00Z', minimumOrderCents: 300000,
        currencyCode: 'ARS', locale: 'es-AR', stockCaps: [], items: habits[0]!.items,
      } })
    }
    unexpected.push(body.action)
    return route.abort()
  })
  return { calls, unexpected, habits, readCart: () => page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? '[]'), cartKey) }
}

test('correo verificado, edición de habitual y recompra con carrito ocupado en móvil', async ({ page }) => {
  const data = await fixture(page, true)
  await page.goto(path)
  await page.getByLabel('Correo electrónico', { exact: true }).fill(email)
  await page.getByRole('button', { name: 'Enviar código por correo' }).click()
  await page.getByLabel('Código de verificación').fill('123456')
  await page.getByRole('button', { name: 'Verificar código' }).click()
  await page.getByRole('button', { name: 'Guardar como habitual' }).click()
  await page.getByLabel('Nombre del habitual').fill('Semanal')
  await page.getByRole('button', { name: 'Guardar habitual' }).click()
  const list = page.getByRole('article', { name: 'Semanal' })
  await list.getByRole('button', { name: 'Editar' }).click()
  await page.getByRole('button', { name: 'Agregar productos' }).click()
  await page.getByRole('button', { name: /Aceite/ }).click()
  await page.getByRole('button', { name: /Agregar al habitual/ }).click()
  await page.getByRole('button', { name: 'Sumar Aceite' }).click()
  await page.getByRole('button', { name: 'Guardar habitual' }).click()
  await expect(list).toContainText('2 × Aceite')
  expect(data.habits[0]?.version).toBe(2)
  expect(await data.readCart()).toEqual(original)
  await list.getByRole('button', { name: 'Volver a pedir' }).click()
  await expect(page.getByText('3 × Arroz')).toBeVisible()
  await expect(page.getByText('1 en tu carrito · +2')).toBeVisible()
  await expect(page.getByText('Agregás 2')).toBeVisible()
  await expect(page.getByText('Precio por cantidad aplicado')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect(await data.readCart()).toEqual(original)
  // En desarrollo, StrictMode puede solicitar dos veces la primera vista.
  const previews = data.calls.filter(action => action === 'source').length
  expect(previews).toBeGreaterThan(0)
  await page.getByRole('button', { name: 'Combinar con mi carrito' }).click()
  await expect(page).toHaveURL(new RegExp(`/t/${slug}/carrito$`))
  await expect(page.getByRole('heading', { name: 'Tu carrito', exact: true })).toBeVisible()
  expect(await data.readCart()).toEqual([
    expect.objectContaining({ key: original[0]!.key, productId: product.id, quantity: 3 }),
    expect.objectContaining({ productId: second.id, quantity: 2 }),
  ])
  expect(data.calls.filter(action => action === 'source')).toHaveLength(previews + 1)
  expect(data.unexpected).toEqual([])
})

test('al vencer la sesión se puede volver al historial sin perder el carrito', async ({ page }) => {
  const data = await fixture(page, true)
  await page.addInitScript((key) => {
    sessionStorage.setItem(key, JSON.stringify({ sessionToken: 'x'.repeat(43), expiresAt: '2025-01-01T00:00:00.000Z' }))
  }, `mozzi:account-v1:store:${slug}`)
  await page.goto(path)
  await expect(page.getByText(/Tu sesión venció/)).toBeVisible()
  await expect(page.getByRole('link', { name: 'Carrito (1)' })).toBeVisible()
  await page.getByLabel('Correo electrónico', { exact: true }).fill(email)
  await page.getByRole('button', { name: 'Enviar código por correo' }).click()
  await expect(page.getByRole('button', { name: /Reenviar en/ })).toBeDisabled()
  await page.getByLabel('Código de verificación').fill('123456')
  await page.getByRole('button', { name: 'Verificar código' }).click()
  await expect(page.getByRole('article', { name: 'Pedido QA-1' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Carrito (1)' })).toBeVisible()
  expect(data.calls).not.toContain('me')
  expect(data.unexpected).toEqual([])
  expect(await data.readCart()).toEqual(original)
})

test('el comercio sin cuentas conserva su tienda y carrito de invitado', async ({ page }) => {
  const data = await fixture(page, false)
  await page.goto(path)
  await expect(page).toHaveURL(new RegExp(`/t/${slug}$`))
  await expect(page.getByRole('heading', { name: 'Almacén de prueba' })).toBeVisible()
  await expect(page.getByText('Mis pedidos', { exact: true })).toHaveCount(0)
  expect(data.calls).toEqual([])
  expect(data.unexpected).toEqual([])
  expect(await data.readCart()).toEqual(original)
})
