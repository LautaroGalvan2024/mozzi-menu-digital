import { readFile } from 'node:fs/promises'
import { expect, test, type Download, type Page } from '@playwright/test'
import { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream, type PDFPage } from 'pdf-lib'
import { disabledStageOneFeatures } from './stage-one-fixture'

const id = (number: number) => `39000000-0000-4000-8000-${String(number).padStart(12, '0')}`
const restaurantId = id(1)
const userId = id(2)
const category = { id: id(3), name: 'Almacén' }
const slug = 'mayorista-las-colonias'
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aR/8AAAAASUVORK5CYII=', 'base64')

function product(number: number, code: string, name: string, basePrice: number) {
  return {
    id: id(number), restaurant_id: restaurantId, category_id: category.id, categories: { name: category.name },
    code, name, description: '', base_price_cents: basePrice, promotional_price_cents: null,
    promotion_starts_at: null, promotion_ends_at: null, active: true, available: true, featured: false,
    family_id: null, variant_attributes: {}, sort_order: number, edit_revision: 1, deleted_at: null,
    image_path: `restaurants/${restaurantId}/products/${id(number)}/image.png`,
    quantity_threshold_minimum: null as number | null, quantity_threshold_unit_price_cents: null as number | null,
    product_quantity_prices: [] as Array<{ quantity: number; total_price_cents: number }>,
  }
}

const oil = {
  ...product(10, 'ACE-900', 'Aceite Cañuelas girasol 900 ml', 350000),
  quantity_threshold_minimum: 3, quantity_threshold_unit_price_cents: 333000,
}
const sugar = product(11, 'AZU-1KG', 'Azúcar común 1 kg', 140000)
const yerba = {
  ...product(12, 'YER-1KG', 'Yerba mate 1 kg', 650000),
  product_quantity_prices: [{ quantity: 2, total_price_cents: 1150000 }],
}
const products = [oil, sugar, yerba, ...Array.from({ length: 60 }, (_, index) =>
  product(100 + index, `GEN-${index + 1}`, `Producto ${index + 1}`, 200000),
)]

async function adminFixture(page: Page) {
  const timestamp = new Date().toISOString()
  const restaurant = {
    id: restaurantId, name: 'Mayorista Las Colonias', trade_name: 'Mayorista Las Colonias', slug, description: '', status: 'active',
    whatsapp_phone_e164: '+5493492123456', address: '', city: '', timezone: 'America/Argentina/Cordoba', currency_code: 'ARS', locale: 'es-AR',
    logo_path: `restaurants/${restaurantId}/logo/image.png`, cover_path: null, primary_color: '#246748', secondary_color: '#edf6ef',
    delivery_enabled: true, pickup_enabled: true, minimum_order_cents: 0, default_preparation_minutes: 30,
    public_menu_enabled: true, store_enabled: false, store_ordering_policy: 'always', store_checkout_whatsapp_enabled: true,
    store_checkout_online_enabled: false, inventory_mode: 'never_enabled', inventory_cutover_id: null, updated_at: timestamp,
  }
  const user = { id: userId, aud: 'authenticated', role: 'authenticated', email: 'admin@example.invalid', app_metadata: {}, user_metadata: {}, factors: [], created_at: timestamp }
  const expiresAt = Math.floor(Date.now() / 1000) + 3600
  const token = [
    Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'),
    Buffer.from(JSON.stringify({ sub: userId, aud: 'authenticated', role: 'authenticated', aal: 'aal1', exp: expiresAt })).toString('base64url'),
    Buffer.from('synthetic-signature').toString('base64url'),
  ].join('.')
  await page.addInitScript(({ session, selected }) => {
    localStorage.setItem('sb-e2e-auth-token', JSON.stringify(session))
    localStorage.setItem('mozzi:selected-restaurant', selected)
  }, { session: { user, access_token: token, refresh_token: 'synthetic-refresh', token_type: 'bearer', expires_in: 3600, expires_at: expiresAt }, selected: restaurantId })
  await page.routeWebSocket('wss://e2e.invalid/**', socket => socket.close())

  const unexpected: string[] = []
  const exportReads: string[][] = []
  const membership = { restaurantId, status: 'active', role: 'restaurant_admin' }
  await page.route('https://e2e.invalid/**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname
    if (path.startsWith('/storage/v1/object/public/restaurant-assets/')) {
      return route.fulfill({ contentType: 'image/png', body: image, headers: { 'access-control-allow-origin': '*' } })
    }
    if (path === '/auth/v1/user') return route.fulfill({ json: user })
    if (path === '/rest/v1/profiles') return route.fulfill({ json: { id: userId, full_name: 'Administración', email: user.email, active: true } })
    if (path === '/rest/v1/restaurants') return route.fulfill({ json: restaurant })
    if (path === '/rest/v1/restaurant_members') return route.fulfill({ json: [{ id: id(4), restaurant_id: restaurantId, role: membership.role, status: membership.status, restaurants: restaurant }] })
    if (path === '/rest/v1/rpc/get_actor_authorization') return route.fulfill({ json: { userId, isSuperAdmin: false, aal: 'aal1', memberships: [membership] } })
    if (path === '/rest/v1/rpc/get_stage_one_features') return route.fulfill({ json: disabledStageOneFeatures })
    if (path === '/rest/v1/rpc/get_catalog_stock') {
      return route.fulfill({ json: { policy: { mode: 'never_enabled', version: '1', cutoverId: null, businessConfirmed: false, businessPolicy: null }, items: [] } })
    }
    if (path === '/rest/v1/categories') return route.fulfill({ json: [category] })
    if (['/rest/v1/orders', '/rest/v1/product_option_groups', '/rest/v1/product_quantity_prices', '/rest/v1/product_families'].includes(path)) return route.fulfill({ json: [] })
    if (path === '/rest/v1/products') {
      expect(url.searchParams.get('restaurant_id')).toBe(`eq.${restaurantId}`)
      const condition = url.searchParams.get('id') ?? ''
      if (condition.startsWith('eq.')) return route.fulfill({ json: products.find(row => row.id === condition.slice(3)) })
      if (url.searchParams.get('select')?.includes('product_quantity_prices(')) {
        expect(url.searchParams.get('deleted_at')).toBe('is.null')
        expect(url.searchParams.get('product_quantity_prices.active')).toBe('eq.true')
        if (condition.startsWith('in.(')) {
          const ids = condition.slice(4, -1).split(',')
          exportReads.push(ids)
          return route.fulfill({ json: products.filter(row => ids.includes(row.id)) })
        }
        const after = condition.startsWith('gt.') ? condition.slice(3) : ''
        return route.fulfill({ json: products.filter(row => row.id > after).slice(0, 30) })
      }
      return route.fulfill({ json: products.slice(0, 50), headers: { 'content-range': `0-49/${products.length}`, 'access-control-expose-headers': 'content-range' } })
    }
    unexpected.push(`${request.method()} ${path}`)
    return route.fulfill({ status: 400, json: { message: 'Unexpected request in the shelf signs fixture' } })
  })
  return { unexpected, exportReads }
}

function pageText(page: PDFPage) {
  const contents = page.node.Contents()
  const streams = contents instanceof PDFArray
    ? Array.from({ length: contents.size() }, (_, index) => contents.lookup(index)) : [contents]
  const commands = streams.map(stream => stream instanceof PDFRawStream
    ? Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1') : '').join('\n')
  return Array.from(commands.matchAll(/<([\da-f]+)>\s*Tj\b/gi), match => Buffer.from(match[1]!, 'hex').toString('latin1')).join(' ').replace(/\s+/g, ' ')
}

async function expectA4(download: Download, filename: string, pageCount: number) {
  expect(download.suggestedFilename()).toBe(filename)
  const pdf = await PDFDocument.load(await readFile((await download.path())!))
  expect(pdf.getPageCount()).toBe(pageCount)
  for (const pdfPage of pdf.getPages()) {
    expect(pdfPage.getWidth()).toBeCloseTo(595.28, 1)
    expect(pdfPage.getHeight()).toBeCloseTo(841.89, 1)
  }
  return pdf.getPages().map(pageText)
}

test.describe('shelf sign PDFs', () => {
  test.skip(Boolean(process.env.E2E_BASE_URL) || process.env.E2E_LIVE === '1', 'The admin catalog is entirely mocked in this suite.')

  test('filters real promotion types and keeps selection across pages of the list', async ({ page }) => {
    const requests = await adminFixture(page)
    await page.goto('/admin/catalogo/productos')
    await page.getByText('Más acciones', { exact: true }).click()
    await page.getByRole('button', { name: 'Impresión para góndola', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Impresión para góndola' })
    const checkbox = (row: { name: string; code: string }) => dialog.getByRole('checkbox', { name: `Seleccionar ${row.name} (${row.code})`, exact: true })
    const normalProduct = checkbox(sugar)
    const offers = dialog.getByRole('checkbox', { name: 'Solo ofertas' })

    await expect(checkbox(oil)).toBeVisible()
    const search = dialog.getByLabel('Buscar por nombre o código')
    await search.fill(sugar.code)
    await expect(normalProduct).toBeVisible()
    await expect(checkbox(oil)).not.toBeVisible()
    await search.clear()
    await offers.check()
    await expect(checkbox(oil)).toBeVisible()
    await expect(checkbox(yerba)).toBeVisible()
    await expect(normalProduct).not.toBeVisible()
    await dialog.getByRole('button', { name: 'Seleccionar todos los resultados' }).click()
    const offersDownload = page.waitForEvent('download')
    await dialog.getByRole('button', { name: 'Descargar PDF' }).click()
    const [offersPage] = await expectA4(await offersDownload, `carteles-gondola-${slug}.pdf`, 1)
    expect(offersPage).toContain('Aceite Cañuelas')
    expect(offersPage).toContain('Yerba mate')
    expect(offersPage).not.toContain('Azúcar')

    await dialog.getByRole('button', { name: 'Limpiar selección' }).click()
    await offers.uncheck()
    const next = dialog.getByRole('button', { name: 'Siguiente', exact: true })
    await checkbox(oil).check()
    await normalProduct.check()
    for (let pageIndex = 0; pageIndex < products.length && !await checkbox(yerba).isVisible(); pageIndex++) await next.click()
    await checkbox(yerba).check()

    const batchDownload = page.waitForEvent('download')
    await dialog.getByRole('button', { name: 'Descargar PDF' }).click()
    const [first, last] = await expectA4(await batchDownload, `carteles-gondola-${slug}.pdf`, 2)
    expect(first).toContain('Aceite Cañuelas')
    expect(first).toContain('3.500,00')
    expect(first).toContain('3.330,00')
    expect(first).toContain('Desde 3 unidades')
    expect(first).toMatch(/por unidad/i)
    expect(first).toContain('Azúcar común')
    expect(first).toContain('1.400,00')
    expect(last).toContain('Yerba mate')
    expect(last).toContain('11.500,00')
    expect(last).toContain('2 unidades')
    expect(requests.exportReads.map(ids => [...ids].sort())).toEqual([[oil.id, yerba.id], [oil.id, sugar.id, yerba.id]])
    expect(requests.unexpected).toEqual([])
  })

  test('downloads one printable sign directly from the saved product', async ({ page }) => {
    const requests = await adminFixture(page)
    await page.goto(`/admin/catalogo/productos/${oil.id}`)
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Descargar cartel de góndola' }).click()
    const [sign] = await expectA4(await download, `cartel-gondola-${slug}.pdf`, 1)
    expect(sign).toContain('Aceite Cañuelas')
    expect(sign).toContain('3.500,00')
    expect(sign).toContain('3.330,00')
    expect(sign).toContain('Desde 3 unidades')
    expect(requests.exportReads).toEqual([[oil.id]])
    expect(requests.unexpected).toEqual([])
  })
})
