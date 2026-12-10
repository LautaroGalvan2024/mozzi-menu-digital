import { readFile } from 'node:fs/promises'
import { expect, test, type Download, type Locator, type Page } from '@playwright/test'
import { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream, type PDFPage } from 'pdf-lib'
import { disabledStageOneFeatures } from './stage-one-fixture'

const id = (number: number) => `39000000-0000-4000-8000-${String(number).padStart(12, '0')}`
const restaurantId = id(1)
const userId = id(2)
const category = { id: id(3), name: 'Almacén' }
const slug = 'mayorista-las-colonias'
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aR/8AAAAASUVORK5CYII=', 'base64')
const productionSmoke = process.env.E2E_SHELF_SIGNS_PRODUCTION === '1'
const appOrigin = 'https://www.mozzi-comercio.online'
const backend = new URL(productionSmoke ? 'https://supabase.mozzi-comercio.online' : 'https://e2e.invalid')
const sessionKey = `sb-${backend.hostname.split('.')[0]}-auth-token`
const productListPath = '/admin/catalogo/productos'
const readRpc = new Set([
  '/rest/v1/rpc/get_actor_authorization', '/rest/v1/rpc/get_stage_one_features', '/rest/v1/rpc/get_catalog_stock',
])

if (productionSmoke && (process.env.E2E_BASE_URL?.trim() !== appOrigin || process.env.E2E_LIVE === '1')) {
  throw new Error('The shelf signs production smoke test requires the canonical production URL with live API access disabled.')
}
if (productionSmoke) {
  test.use({ serviceWorkers: 'block', launchOptions: { args: ['--disable-background-networking', '--dns-prefetch-disable', '--no-pings'] } })
}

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
const cookies = product(13, 'CAC-225', 'Galletitas Cachafaz Integrales Avena y Pasas 225 g', 240000)
const tomato = product(14, 'PUR-210', 'Puré de tomate 210 g', 60000)
const products = [oil, sugar, yerba, ...Array.from({ length: 60 }, (_, index) =>
  product(100 + index, `GEN-${index + 1}`, `Producto ${index + 1}`, 200000),
)]

async function adminFixture(page: Page, rows = products) {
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
  const unexpected: string[] = []
  if (productionSmoke) {
    // Exercise deployed frontend files only. All data and authentication are intercepted below.
    await page.context().route('**/*', async route => {
      const request = route.request()
      const url = new URL(request.url())
      const isFrontend = url.origin === appOrigin && request.method() === 'GET' && (
        url.pathname === productListPath || rows.some(row => url.pathname === `${productListPath}/${row.id}`) ||
        ['/assets/', '/brand/', '/fonts/'].some(prefix => url.pathname.startsWith(prefix)) ||
        url.pathname === '/favicon.png' || url.pathname === '/icons.svg'
      )
      if (isFrontend) {
        const response = await route.fetch({ maxRedirects: 0 })
        if (response.status() < 300 || response.status() >= 400) return route.fulfill({ response })
      }
      unexpected.push(`${request.method()} ${url.origin}${url.pathname}`)
      return route.abort()
    })
    await page.context().routeWebSocket('**/*', socket => socket.close())
  } else {
    await page.routeWebSocket('wss://e2e.invalid/**', socket => socket.close())
  }
  await page.addInitScript(({ session, selected, key }) => {
    localStorage.setItem(key, JSON.stringify(session))
    localStorage.setItem('mozzi:selected-restaurant', selected)
  }, { session: { user, access_token: token, refresh_token: 'synthetic-refresh', token_type: 'bearer', expires_in: 3600, expires_at: expiresAt }, selected: restaurantId, key: sessionKey })

  const exportReads: string[][] = []
  const membership = { restaurantId, status: 'active', role: 'restaurant_admin' }
  await page.route(`${backend.origin}/**`, async route => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname
    if (request.method() !== 'GET' && !(request.method() === 'POST' && readRpc.has(path))) {
      unexpected.push(`${request.method()} ${path}`)
      return route.abort()
    }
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
      if (condition.startsWith('eq.')) return route.fulfill({ json: rows.find(row => row.id === condition.slice(3)) })
      if (url.searchParams.get('select')?.includes('product_quantity_prices(')) {
        expect(url.searchParams.get('deleted_at')).toBe('is.null')
        expect(url.searchParams.get('product_quantity_prices.active')).toBe('eq.true')
        if (condition.startsWith('in.(')) {
          const ids = condition.slice(4, -1).split(',')
          exportReads.push(ids)
          return route.fulfill({ json: rows.filter(row => ids.includes(row.id)) })
        }
        const after = condition.startsWith('gt.') ? condition.slice(3) : ''
        return route.fulfill({ json: rows.filter(row => row.id > after).slice(0, 30) })
      }
      const firstPage = rows.slice(0, 50)
      return route.fulfill({ json: firstPage, headers: { 'content-range': `0-${firstPage.length - 1}/${rows.length}`, 'access-control-expose-headers': 'content-range' } })
    }
    unexpected.push(`${request.method()} ${path}`)
    return route.fulfill({ status: 400, json: { message: 'Unexpected request in the shelf signs fixture' } })
  })
  return { unexpected, exportReads }
}

function pageContents(page: PDFPage) {
  const contents = page.node.Contents()
  const streams = contents instanceof PDFArray
    ? Array.from({ length: contents.size() }, (_, index) => contents.lookup(index)) : [contents]
  const commands = streams.map(stream => stream instanceof PDFRawStream
    ? Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1') : '').join('\n')
  const cutPaths = [...commands.matchAll(/\[[\d.]+(?: [\d.]+)+\] \d+ d\n1 0 0 1 ([\d.]+) ([\d.]+) cm\n(?:1 0 0 1 0 0 cm\n){2}0 0 m\n0 ([\d.]+) l\n([\d.]+) \3 l\n\4 0 l\nh\nS\b/g)]
  return {
    text: pdfText(commands),
    guides: cutPaths.map((path, index) => ({
      x: Number(path[1]), y: Number(path[2]), height: Number(path[3]), width: Number(path[4]),
      text: pdfText(commands.slice(path.index, cutPaths[index + 1]?.index)),
    })),
  }
}

function pdfText(commands: string) {
  return Array.from(commands.matchAll(/<([\da-f]+)>\s*Tj\b/gi), match => Buffer.from(match[1]!, 'hex').toString('latin1')).join(' ').replace(/\s+/g, ' ')
}

function expectFixedGuides(page: ReturnType<typeof pageContents>, names: readonly string[]) {
  // Match the physical dimensions and slot positions of the released four-product A4 layout.
  const height = 187.9725
  const width = 547.28
  const margin = 24
  const gap = 14
  expect(page.guides).toHaveLength(names.length)
  for (const [slot, name] of names.entries()) {
    const guide = page.guides[slot]!
    expect(guide.x).toBeCloseTo(margin, 3)
    expect(guide.y).toBeCloseTo(841.89 - margin - height - slot * (height + gap), 3)
    expect(guide.width).toBeCloseTo(width, 3)
    expect(guide.height).toBeCloseTo(height, 3)
    expect(guide.text).toContain(name)
    expect(page.text.split(name)).toHaveLength(2)
  }
}

async function expectA4(download: Download, filename: string, pageCount: number) {
  expect(download.suggestedFilename()).toBe(filename)
  const pdf = await PDFDocument.load(await readFile((await download.path())!))
  expect(pdf.getPageCount()).toBe(pageCount)
  for (const pdfPage of pdf.getPages()) {
    expect(pdfPage.getWidth()).toBeCloseTo(595.28, 1)
    expect(pdfPage.getHeight()).toBeCloseTo(841.89, 1)
  }
  return pdf.getPages().map(pageContents)
}

async function selectProductsDialog(page: Page) {
  await page.goto(productListPath)
  await page.getByText('Más acciones', { exact: true }).click()
  await page.getByRole('button', { name: 'Impresión para góndola', exact: true }).click()
  return page.getByRole('dialog', { name: 'Impresión para góndola' })
}

async function downloadPdf(page: Page, dialog: Locator) {
  const button = dialog.getByRole('button', { name: 'Descargar PDF', exact: true })
  await expect(button).toBeEnabled()
  const download = page.waitForEvent('download')
  await button.click()
  return download
}

async function expectPreviewPage(dialog: Locator, current: number, total: number) {
  const canvas = dialog.getByRole('img', { name: `Vista previa A4, página ${current} de ${total}`, exact: true })
  await expect(canvas).toBeVisible()
  await expect.poll(() => canvas.evaluate(node => {
    if (!(node instanceof HTMLCanvasElement) || !node.width || !node.height) return false
    const pixels = node.getContext('2d')?.getImageData(0, 0, node.width, node.height).data
    return pixels?.some((value, offset) => offset % 4 === 0 && value < 128 && pixels[offset + 3]! > 128) ?? false
  })).toBe(true)
}

test.describe('shelf sign PDFs', () => {
  test.skip(!productionSmoke && (Boolean(process.env.E2E_BASE_URL) || process.env.E2E_LIVE === '1'), 'The admin catalog is entirely mocked in this suite.')

  test('filters real promotion types and keeps selection across pages of the list', async ({ page }) => {
    const requests = await adminFixture(page)
    const dialog = await selectProductsDialog(page)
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
    const [offersPage] = await expectA4(await downloadPdf(page, dialog), `carteles-gondola-${slug}.pdf`, 1)
    expectFixedGuides(offersPage!, [oil.name, yerba.name])
    expect(offersPage?.text).toContain('Aceite Cañuelas')
    expect(offersPage?.text).toContain('Yerba mate')
    expect(offersPage?.text).not.toContain('Azúcar')

    await dialog.getByRole('button', { name: 'Limpiar selección' }).click()
    await offers.uncheck()
    const next = dialog.getByRole('button', { name: 'Siguiente', exact: true })
    await checkbox(oil).check()
    await normalProduct.check()
    for (let pageIndex = 0; pageIndex < products.length && !await checkbox(yerba).isVisible(); pageIndex++) await next.click()
    await checkbox(yerba).check()

    const [first, last] = await expectA4(await downloadPdf(page, dialog), `carteles-gondola-${slug}.pdf`, 2)
    expectFixedGuides(first!, [oil.name, sugar.name])
    expectFixedGuides(last!, [yerba.name])
    expect(first?.text).toContain('Aceite Cañuelas')
    expect(first?.text).toContain('3.500,00')
    expect(first?.text).toContain('3.330,00')
    expect(first?.text).toContain('Desde 3 unidades')
    expect(first?.text).toMatch(/por unidad/i)
    expect(first?.text).toContain('Azúcar común')
    expect(first?.text).toContain('1.400,00')
    expect(last?.text).toContain('Yerba mate')
    expect(last?.text).toContain('11.500,00')
    expect(last?.text).toContain('2 unidades')
    expect(requests.exportReads.map(ids => [...ids].sort())).toEqual(expect.arrayContaining([[oil.id, yerba.id], [oil.id, sugar.id, yerba.id]]))
    expect(requests.unexpected).toEqual([])
  })

  test('previews and downloads all three layouts without changing the selection', async ({ page }) => {
    const requests = await adminFixture(page, [oil, sugar, yerba, cookies, tomato])
    const dialog = await selectProductsDialog(page)
    const density = dialog.getByRole('combobox', { name: 'Productos por hoja' })
    await expect(density).toHaveValue('2')
    await expect(dialog.getByRole('button', { name: 'Descargar PDF', exact: true })).toBeDisabled()
    await dialog.getByRole('button', { name: 'Seleccionar todos los resultados' }).click()

    for (const perPage of [2, 3, 4]) {
      await density.selectOption(String(perPage))
      const signs = [oil, sugar, cookies, tomato, yerba]
      const total = Math.ceil(signs.length / perPage)
      await expect(dialog.getByText(`5 productos seleccionados · ${total} hojas A4`, { exact: true })).toBeVisible()
      await expectPreviewPage(dialog, 1, total)
      const next = dialog.getByRole('button', { name: 'Página siguiente', exact: true })
      await next.click()
      await expectPreviewPage(dialog, 2, total)
      await expect(next).toBeEnabled({ enabled: total > 2 })
      await dialog.getByRole('button', { name: 'Página anterior', exact: true }).click()
      await expectPreviewPage(dialog, 1, total)

      const pages = await expectA4(await downloadPdf(page, dialog), `carteles-gondola-${slug}.pdf`, total)
      for (const [index, actual] of pages.entries()) {
        const names = signs.slice(index * perPage, (index + 1) * perPage).map(sign => sign.name)
        expectFixedGuides(actual, names)
      }
      for (const sign of signs) expect(pages.filter(sheet => sheet.text.includes(sign.name))).toHaveLength(1)
      expect(pages[0]?.text).toContain('3.500,00')
      expect(pages[0]?.text).toContain('3.330,00')
      expect(pages[0]?.text).toContain('Desde 3 unidades')
      expect(pages.at(-1)?.text).toContain('11.500,00')
    }
    expect(requests.unexpected).toEqual([])
  })

  test('previews and downloads one sign directly from the saved product', async ({ page }) => {
    const requests = await adminFixture(page)
    await page.goto(`/admin/catalogo/productos/${oil.id}`)
    await page.getByRole('button', { name: 'Descargar cartel de góndola' }).click()
    const dialog = page.getByRole('dialog', { name: 'Impresión para góndola' })
    const density = dialog.getByRole('combobox', { name: 'Productos por hoja' })
    for (const perPage of ['2', '3', '4']) {
      await density.selectOption(perPage)
      await expectPreviewPage(dialog, 1, 1)
      const [sign] = await expectA4(await downloadPdf(page, dialog), `cartel-gondola-${slug}.pdf`, 1)
      expectFixedGuides(sign!, [oil.name])
      expect(sign?.text).toContain('3.500,00')
      expect(sign?.text).toContain('3.330,00')
      expect(sign?.text).toContain('Desde 3 unidades')
    }
    expect(requests.exportReads).toContainEqual([oil.id])
    expect(requests.unexpected).toEqual([])
  })
})
