import { readFile } from 'node:fs/promises'
import { expect, test, type Download, type Locator, type Page } from '@playwright/test'
import { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream, PrintScaling, type PDFPage } from 'pdf-lib'
import { disabledStageOneFeatures } from './stage-one-fixture'

const id = (number: number) => `39000000-0000-4000-8000-${String(number).padStart(12, '0')}`
const restaurantId = id(1)
const userId = id(2)
const category = { id: id(3), name: 'Almacén' }
const slug = 'mayorista-las-colonias'
const demoPhoto = new URL('../scripts/catalog-seed/images/pizza-mozzarella.webp', import.meta.url)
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
    code, name, description: '', base_price_cents: basePrice, promotional_price_cents: null as number | null,
    promotion_starts_at: null as string | null, promotion_ends_at: null as string | null, active: true, available: true, featured: false,
    family_id: null, variant_attributes: {}, sort_order: number, edit_revision: 1, deleted_at: null,
    image_path: `restaurants/${restaurantId}/products/${id(number)}/image.webp` as string | null,
    quantity_threshold_minimum: null as number | null, quantity_threshold_unit_price_cents: null as number | null,
    product_quantity_prices: [] as Array<{ quantity: number; total_price_cents: number }>,
  }
}

const oil = {
  ...product(10, 'ACE-900', 'Aceite Cañuelas girasol 900 ml', 350000),
  image_path: `restaurants/${restaurantId}/products/${id(10)}/photo-1200.webp`,
  quantity_threshold_minimum: 3, quantity_threshold_unit_price_cents: 333000,
}
const sugar = { ...product(11, 'AZU-1KG', 'Azúcar común 1 kg', 140000), image_path: null }
const yerba = {
  ...product(12, 'YER-1KG', 'Yerba mate 1 kg', 650000),
  product_quantity_prices: [{ quantity: 2, total_price_cents: 1150000 }],
}
const cookies = product(13, 'CAC-225', 'Galletitas Cachafaz Integrales Avena y Pasas 225 g', 240000)
const dayFromNow = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString()
const tomato = {
  ...product(14, 'PUR-210', 'Puré de tomate 210 g', 60000),
  promotional_price_cents: 55000, promotion_starts_at: dayFromNow(-3), promotion_ends_at: dayFromNow(-2),
}
const coffee = {
  ...product(15, 'CAF-250', 'Café tostado 250 g', 200000),
  promotional_price_cents: 180000, promotion_starts_at: dayFromNow(-1), promotion_ends_at: dayFromNow(1),
}
const tea = { ...product(16, 'TE-25', 'Té negro 25 saquitos', 100000), image_path: null }
const donFrancisco = {
  ...product(17, '7798079670059', 'Puré de Tomate Don Francisco Botella 950g', 152000),
  image_path: 'restaurants/3f604164-5332-4c77-b9b3-6f35a5eddff8/products/088d92bb-2c23-44b8-9899-2886f043ff45/4fc6ff11-9b3f-46bf-bf02-3c436ad1aaa7-w177-177.webp',
  quantity_threshold_minimum: 3, quantity_threshold_unit_price_cents: 144000,
}
const products = [oil, sugar, yerba, ...Array.from({ length: 60 }, (_, index) =>
  product(100 + index, `GEN-${index + 1}`, `Producto ${index + 1}`, 200000),
)]

async function adminFixture(page: Page, rows = products, showLogo = true) {
  const timestamp = new Date().toISOString()
  const image = await readFile(demoPhoto)
  const restaurant = {
    id: restaurantId, name: 'Mayorista Las Colonias', trade_name: 'Mayorista Las Colonias', slug, description: '', status: 'active',
    whatsapp_phone_e164: '+5493492123456', address: '', city: '', timezone: 'America/Argentina/Cordoba', currency_code: 'ARS', locale: 'es-AR',
    logo_path: showLogo ? `restaurants/${restaurantId}/logo/image.webp` : null, cover_path: null, primary_color: '#246748', secondary_color: '#edf6ef',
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
  const oilPhotoReads: string[] = []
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
      const headers = { 'access-control-allow-origin': '*' }
      if (path.includes(`/products/${tomato.id}/`)) return route.fulfill({ status: 404, headers })
      if (path.includes(`/products/${oil.id}/`)) {
        if (request.resourceType() === 'fetch') oilPhotoReads.push(path.split('/').at(-1)!)
        if (!path.endsWith('/photo-320.webp')) return route.fulfill({ status: 404, headers })
      }
      return route.fulfill({ contentType: 'image/webp', body: image, headers })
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
      // The admin list also reads packs, but includes their status and uses offset pagination.
      if (url.searchParams.get('select')?.includes('product_quantity_prices(quantity,total_price_cents)')) {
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
      const firstPage = rows.slice(0, 50).map(row => ({
        ...row, product_quantity_prices: row.product_quantity_prices.map(pack => ({ ...pack, active: true })),
      }))
      return route.fulfill({ json: firstPage, headers: { 'content-range': `0-${firstPage.length - 1}/${rows.length}`, 'access-control-expose-headers': 'content-range' } })
    }
    unexpected.push(`${request.method()} ${path}`)
    return route.fulfill({ status: 400, json: { message: 'Unexpected request in the shelf signs fixture' } })
  })
  return { unexpected, exportReads, oilPhotoReads }
}

function pageContents(page: PDFPage) {
  const contents = page.node.Contents()
  const streams = contents instanceof PDFArray
    ? Array.from({ length: contents.size() }, (_, index) => contents.lookup(index)) : [contents]
  const commands = streams.map(stream => stream instanceof PDFRawStream
    ? Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1') : '').join('\n')
  const frames = [...commands.matchAll(/([\d.]+) w\n\[([\d. ]*)\] \d+ d\n1 0 0 1 ([\d.]+) ([\d.]+) cm\n(?:1 0 0 1 0 0 cm\n){2}0 0 m\n0 ([\d.]+) l\n([\d.]+) \5 l\n\6 0 l\nh\nS\b/g)]
    .map(path => ({
      index: path.index, dashed: Boolean(path[2]), stroke: Number(path[1]),
      x: Number(path[3]), y: Number(path[4]), height: Number(path[5]), width: Number(path[6]),
    }))
  const cutPaths = frames.filter(frame => frame.dashed)
  return {
    text: pdfText(commands),
    innerFrames: frames.filter(frame => !frame.dashed),
    guides: cutPaths.map((frame, index) => {
      const card = commands.slice(frame.index, cutPaths[index + 1]?.index)
      return {
        ...frame,
        text: pdfText(card), imageCount: [...card.matchAll(/\/\S+ Do\b/g)].length,
      }
    }),
  }
}

function pdfText(commands: string) {
  return Array.from(commands.matchAll(/<([\da-f]+)>\s*Tj\b/gi), match => Buffer.from(match[1]!, 'hex').toString('latin1')).join(' ').replace(/\s+/g, ' ')
}

const slotMm = Array.from({ length: 6 }, (_, slot) => ({
  x: slot % 2 === 0 ? 6 : 107.5,
  top: 13 + Math.floor(slot / 2) * 89.5,
  width: 96.5, height: 85,
}))

function expectFixedGuides(page: ReturnType<typeof pageContents>, names: readonly string[]) {
  const pt = (mm: number) => mm * 72 / 25.4
  expect(page.guides).toHaveLength(names.length)
  expect(page.innerFrames).toHaveLength(names.length)
  for (const [slot, name] of names.entries()) {
    const guide = page.guides[slot]!
    const inner = page.innerFrames[slot]!
    const expected = slotMm[slot]!
    expect(guide.x).toBeCloseTo(pt(expected.x), 3)
    expect(guide.y).toBeCloseTo(841.89 - pt(expected.top + expected.height), 3)
    expect(guide.width).toBeCloseTo(pt(expected.width), 3)
    expect(guide.height).toBeCloseTo(pt(expected.height), 3)
    expect(guide.y - guide.stroke / 2).toBeGreaterThanOrEqual(pt(20) - 0.35)
    expect(inner.x).toBeCloseTo(guide.x + pt(1.4), 3)
    expect(inner.y).toBeCloseTo(guide.y + pt(1.4), 3)
    expect(inner.width).toBeCloseTo(guide.width - pt(2.8), 3)
    expect(inner.height).toBeCloseTo(guide.height - pt(2.8), 3)
    expect(guide.text).toContain(name)
    expect(page.text.split(name)).toHaveLength(2)
  }
}

async function expectA4(download: Download, filename: string, pageCount: number, printed?: Buffer) {
  expect(download.suggestedFilename()).toBe(filename)
  const bytes = await readFile((await download.path())!)
  if (printed) expect(bytes.equals(printed)).toBe(true)
  const pdf = await PDFDocument.load(bytes)
  expect(pdf.getPageCount()).toBe(pageCount)
  expect(pdf.catalog.getViewerPreferences()?.getPrintScaling()).toBe(PrintScaling.None)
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

type PrintCaptureWindow = Window & { __shelfPrintedPdf?: Blob }

async function printPdf(page: Page, dialog: Locator) {
  const button = dialog.getByRole('button', { name: 'Abrir para imprimir', exact: true })
  await expect(button).toBeEnabled()
  await page.evaluate(() => {
    const createObjectURL = URL.createObjectURL.bind(URL)
    const click = HTMLAnchorElement.prototype.click
    const urls = new Map<string, Blob>()
    const target = window as PrintCaptureWindow
    URL.createObjectURL = value => {
      const url = createObjectURL(value)
      if (value instanceof Blob && value.type === 'application/pdf') urls.set(url, value)
      return url
    }
    HTMLAnchorElement.prototype.click = function () {
      const pdf = this.target === '_blank' ? urls.get(this.href) : undefined
      if (pdf) target.__shelfPrintedPdf = pdf
      click.call(this)
    }
  })
  const opened = page.context().waitForEvent('page', { timeout: 10_000 })
  await button.click()
  const printTab = await opened
  try {
    // The headless native PDF viewer does not expose its blob URL to Playwright.
    const bytes = await page.evaluate(async () => {
      const pdf = (window as PrintCaptureWindow).__shelfPrintedPdf
      if (!pdf) throw new Error('Abrir para imprimir no abrió el PDF de la vista previa.')
      return Array.from(new Uint8Array(await pdf.arrayBuffer()))
    })
    return Buffer.from(bytes)
  } finally {
    await printTab.close()
  }
}

async function expectPreviewPage(dialog: Locator, current: number, total: number, signs: number) {
  const canvas = dialog.getByRole('img', { name: `Vista previa A4, página ${current} de ${total}`, exact: true })
  await expect(canvas).toBeVisible()
  await expect.poll(() => canvas.evaluate((node, slots) => {
    if (!(node instanceof HTMLCanvasElement) || !node.width || !node.height) return []
    const context = node.getContext('2d')
    return slots.map(({ x, top, width, height }) => {
      const pixels = context?.getImageData(
        Math.round((x + 3) / 210 * node.width), Math.round((top + 3) / 297 * node.height),
        Math.round((width - 6) / 210 * node.width), Math.round((height - 6) / 297 * node.height),
      ).data
      return pixels?.some((value, offset) => offset % 4 === 0 && value < 128 && pixels[offset + 3]! > 128) ?? false
    })
  }, slotMm)).toEqual(slotMm.map((_, index) => index < signs))
}

async function expectPreviewPhoto(dialog: Locator, slot: number) {
  const canvas = dialog.getByRole('img', { name: 'Vista previa A4, página 1 de 1', exact: true })
  await expect.poll(() => canvas.evaluate((node, card) => {
    if (!(node instanceof HTMLCanvasElement)) return false
    // Sample only the photo area, away from the colored promotion panel.
    const pixels = node.getContext('2d')?.getImageData(
      Math.round((card.x + 5) / 210 * node.width), Math.round((card.top + 5) / 297 * node.height),
      Math.round(31 / 210 * node.width), Math.round(37 / 297 * node.height),
    ).data
    if (!pixels) return false
    const colored = pixels.reduce((count, red, offset) =>
      count + Number(offset % 4 === 0 && pixels[offset + 3]! > 128 && red > pixels[offset + 2]! + 35), 0)
    return colored > pixels.length / 400
  }, slotMm[slot]!)).toBe(true)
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

    const [sheet] = await expectA4(await downloadPdf(page, dialog), `carteles-gondola-${slug}.pdf`, 1)
    expectFixedGuides(sheet!, [oil.name, sugar.name, yerba.name])
    expect(sheet?.text).toContain('Aceite Cañuelas')
    expect(sheet?.text).toContain('3.500,00')
    expect(sheet?.text).toContain('3.330,00')
    expect(sheet?.text).toContain('Desde 3 unidades')
    expect(sheet?.text).toMatch(/por unidad/i)
    expect(sheet?.text).toContain('Azúcar común')
    expect(sheet?.text).toContain('1.400,00')
    expect(sheet?.text).toContain('Yerba mate')
    expect(sheet?.text).toContain('11.500,00')
    expect(sheet?.text).toContain('2 unidades')
    expect(requests.exportReads.map(ids => [...ids].sort())).toEqual(expect.arrayContaining([[oil.id, yerba.id], [oil.id, sugar.id, yerba.id]]))
    expect(requests.oilPhotoReads.slice(0, 3)).toEqual(['photo-640.webp', 'photo-1200.webp', 'photo-320.webp'])
    expect(requests.unexpected).toEqual([])
  })

  test('previews and downloads all compact layouts without changing the selection', async ({ page }) => {
    const signs = [oil, sugar, coffee, cookies, tomato, tea, yerba]
    const requests = await adminFixture(page, [...signs].sort((left, right) => left.id.localeCompare(right.id)), false)
    const dialog = await selectProductsDialog(page)
    const density = dialog.getByRole('combobox', { name: 'Productos por hoja' })
    await expect(density).toHaveValue('6')
    await expect(dialog.getByRole('button', { name: 'Descargar PDF', exact: true })).toBeDisabled()
    await expect(dialog.getByRole('button', { name: 'Abrir para imprimir', exact: true })).toBeDisabled()
    await dialog.getByRole('button', { name: 'Seleccionar todos los resultados' }).click()

    for (const perPage of [6, 2, 3, 4]) {
      if (perPage !== 6) await density.selectOption(String(perPage))
      const total = Math.ceil(signs.length / perPage)
      await expect(dialog.getByText(`7 productos seleccionados · ${total} hojas A4`, { exact: true })).toBeVisible()
      await expectPreviewPage(dialog, 1, total, perPage)
      const next = dialog.getByRole('button', { name: 'Página siguiente', exact: true })
      await next.click()
      await expectPreviewPage(dialog, 2, total, Math.min(perPage, signs.length - perPage))
      await expect(next).toBeEnabled({ enabled: total > 2 })
      await dialog.getByRole('button', { name: 'Página anterior', exact: true }).click()
      await expectPreviewPage(dialog, 1, total, perPage)

      const printed = perPage === 6 ? await printPdf(page, dialog) : undefined
      const pages = await expectA4(await downloadPdf(page, dialog), `carteles-gondola-${slug}.pdf`, total, printed)
      for (const [index, actual] of pages.entries()) {
        const names = signs.slice(index * perPage, (index + 1) * perPage).map(sign => sign.name)
        expectFixedGuides(actual, names)
      }
      for (const sign of signs) expect(pages.filter(sheet => sheet.text.includes(sign.name))).toHaveLength(1)
      const guides = pages.flatMap(sheet => sheet.guides)
      expect(guides[0]).toMatchObject({ imageCount: 1, text: expect.stringContaining('3.500,00') })
      expect(guides[0]?.text).toMatch(/oferta por unidad.*3\.330,00.*desde 3 unidades/i)
      expect(guides[1]).toMatchObject({ imageCount: 0, text: expect.stringContaining('1.400,00') })
      expect(guides[2]?.text).toMatch(/2\.000,00.*1\.800,00/)
      expect(guides[4]).toMatchObject({ imageCount: 0, text: expect.stringContaining('600,00') })
      expect(guides[4]?.text).not.toContain('550,00')
      expect(guides[6]?.text).toMatch(/oferta por combo.*11\.500,00.*2 unidades/i)
      for (const guide of guides) expect(guide.text).not.toMatch(/sin foto/i)

      if (perPage === 6) {
        const lastProduct = dialog.getByRole('checkbox', { name: `Seleccionar ${yerba.name} (${yerba.code})`, exact: true })
        await lastProduct.uncheck()
        await expect(dialog.getByText('6 productos seleccionados · 1 hoja A4', { exact: true })).toBeVisible()
        await expectPreviewPage(dialog, 1, 1, 6)
        await expectPreviewPhoto(dialog, 0)
        const [full] = await expectA4(await downloadPdf(page, dialog), `carteles-gondola-${slug}.pdf`, 1)
        expectFixedGuides(full!, signs.slice(0, 6).map(sign => sign.name))
        await lastProduct.check()
      }
    }
    expect(requests.unexpected).toEqual([])
  })

  test('previews and downloads one sign directly from the saved product', async ({ page }) => {
    const requests = await adminFixture(page)
    await page.goto(`/admin/catalogo/productos/${oil.id}`)
    await page.getByRole('button', { name: 'Descargar cartel de góndola' }).click()
    const dialog = page.getByRole('dialog', { name: 'Impresión para góndola' })
    const density = dialog.getByRole('combobox', { name: 'Productos por hoja' })
    await expect(density).toHaveValue('6')
    for (const perPage of ['6', '2', '3', '4']) {
      if (perPage !== '6') await density.selectOption(perPage)
      await expectPreviewPage(dialog, 1, 1, 1)
      const printed = perPage === '6' ? await printPdf(page, dialog) : undefined
      const [sign] = await expectA4(await downloadPdf(page, dialog), `cartel-gondola-${slug}.pdf`, 1, printed)
      expectFixedGuides(sign!, [oil.name])
      expect(sign?.text).toContain('3.500,00')
      expect(sign?.text).toContain('3.330,00')
      expect(sign?.text).toContain('Desde 3 unidades')
    }
    expect(requests.exportReads).toContainEqual([oil.id])
    expect(requests.unexpected).toEqual([])
  })

  test('recovers a cached image for the preview and both PDF downloads', async ({ page }) => {
    const requests = await adminFixture(page, [sugar, donFrancisco], false)
    const url = `${backend.origin}/storage/v1/object/public/restaurant-assets/${donFrancisco.image_path}`
    await page.addInitScript(target => {
      const nativeFetch = window.fetch.bind(window)
      const cacheModes: RequestCache[] = []
      Object.defineProperty(window, '__shelfPhotoCacheModes', { value: cacheModes })
      window.fetch = (input, init) => {
        const requestUrl = input instanceof Request ? input.url : String(input)
        if (requestUrl !== target) return nativeFetch(input, init)
        const cache = init?.cache ?? (input instanceof Request ? input.cache : 'default')
        cacheModes.push(cache)
        // A normal image GET warmed the URL without CORS response headers.
        const warmed = Array.from(document.images).some(image => image.currentSrc === target && image.complete && image.naturalWidth > 0)
        if (warmed && cache !== 'reload') return Promise.reject(new TypeError('Failed to fetch'))
        return nativeFetch(input, init)
      }
    }, url)
    const expectWarmImage = async () => {
      const image = page.locator(`img[src="${url}"]`).first()
      await expect(image).toBeVisible()
      await expect.poll(() => image.evaluate(node => node instanceof HTMLImageElement && node.complete && node.naturalWidth > 0)).toBe(true)
    }
    const expectReload = async () => {
      const cacheModes = await page.evaluate(() => (window as Window & { __shelfPhotoCacheModes: RequestCache[] }).__shelfPhotoCacheModes)
      expect(cacheModes).toEqual(['default', 'reload'])
    }

    await page.goto(productListPath)
    await expectWarmImage()
    await page.getByText('Más acciones', { exact: true }).click()
    await page.getByRole('button', { name: 'Impresión para góndola', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Impresión para góndola' })
    await dialog.getByRole('button', { name: 'Seleccionar todos los resultados' }).click()
    await expectPreviewPage(dialog, 1, 1, 2)
    const [lot] = await expectA4(await downloadPdf(page, dialog), `carteles-gondola-${slug}.pdf`, 1)
    expectFixedGuides(lot!, [sugar.name, donFrancisco.name])
    expect(lot?.guides.map(guide => guide.imageCount)).toEqual([0, 1])
    expect(lot?.text).not.toMatch(/sin foto/i)
    await expectPreviewPhoto(dialog, 1)
    await expectReload()

    await page.goto(`${productListPath}/${donFrancisco.id}`)
    await expectWarmImage()
    await page.getByRole('button', { name: 'Descargar cartel de góndola', exact: true }).click()
    await expectPreviewPage(dialog, 1, 1, 1)
    const [single] = await expectA4(await downloadPdf(page, dialog), `cartel-gondola-${slug}.pdf`, 1)
    expectFixedGuides(single!, [donFrancisco.name])
    expect(single?.guides[0]?.imageCount).toBe(1)
    await expectPreviewPhoto(dialog, 0)
    await expectReload()
    expect(requests.unexpected).toEqual([])
  })
})
