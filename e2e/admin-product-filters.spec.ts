import { expect, test, type Page } from '@playwright/test'
import { offerOrderFixture, restaurantId, slug } from './offer-order-fixture'

const path = '/admin/catalogo/productos'
const id = (n: number) => '36100000-0000-4000-8000-' + String(n).padStart(12, '0')
const pantry = { id: id(1), name: 'Almacén', active: true }
const drinks = { id: id(2), name: 'Bebidas', active: true }
const photo = 'products/limonada.webp'
type Mode = 'enforced' | 'never_enabled' | 'paused' | 'counting'

function catalog(now: number) {
  const date = (minutes: number) => new Date(now + minutes * 60_000).toISOString()
  const offer = { promotional_price_cents: 80000, promotion_starts_at: date(-10), promotion_ends_at: date(10) }
  function product(n: number, name: string, category = pantry) {
    return {
      id: id(100 + n), name, code: 'SKU-' + n, description: '', category_id: category.id, categories: category,
      image_path: null, family_id: null, product_families: null, active: true, available: true, featured: false, sort_order: n,
      base_price_cents: 100000, promotional_price_cents: null, promotion_starts_at: null, promotion_ends_at: null,
      quantity_threshold_minimum: null, quantity_threshold_unit_price_cents: null, product_quantity_prices: [], inventory_balances: [],
    }
  }
  return [
    { ...product(1, 'Yerba reservada'), inventory_balances: [{ on_hand: 6, reserved: 6 }] },
    { ...product(2, 'Yerba agotada'), inventory_balances: [{ on_hand: 0, reserved: 0 }] },
    { ...product(3, 'Yerba suave'), available: false },
    { ...product(4, 'Yerba compuesta'), active: false },
    product(5, 'Yerba sin seguimiento'),
    { ...product(6, 'Yerba tradicional'), inventory_balances: [{ on_hand: 6, reserved: 5 }] },
    { ...product(7, 'Café vencido'), ...offer, promotion_ends_at: date(0) },
    { ...product(8, 'Café programado'), ...offer, promotion_starts_at: date(1) },
    { ...product(9, 'Café frío', drinks), ...offer },
    { ...product(10, 'Café molido'), ...offer, image_path: photo },
    { ...product(11, 'Café en cápsulas'), ...offer, family_id: id(3), product_families: { active: true, image_path: photo } },
    { ...product(12, 'Café mayorista'), quantity_threshold_minimum: 6, quantity_threshold_unit_price_cents: 75000 },
    // La mayoría de las ofertas queda fuera de los primeros 500 candidatos.
    ...Array.from({ length: 500 }, (_, i) => product(i + 13, 'Café regular ' + (i + 1))),
    ...Array.from({ length: 50 }, (_, i) => ({ ...product(i + 513, 'Café tostado ' + (i + 1)), ...offer })),
  ]
}

const normalize = (term: string) => term.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')

async function openProducts(page: Page, mode: Mode, storeEnabled = true) {
  const { unexpected } = await offerOrderFixture(page, undefined, storeEnabled)
  const now = Date.now()
  // Fijar la hora sin interrumpir la espera del buscador.
  await page.clock.setFixedTime(new Date(now))
  const rows = catalog(now)
  await page.route('**/rest/v1/restaurants?**', route => route.fulfill({ json: {
    id: restaurantId, slug, name: 'Despensa del Parque', trade_name: 'Despensa del Parque', description: '', status: 'active',
    whatsapp_phone_e164: '+5491100000000', address: '', city: '', timezone: 'America/Argentina/Cordoba', currency_code: 'ARS',
    locale: 'es-AR', logo_path: null, cover_path: null, primary_color: '#246748', secondary_color: '#edf6ef',
    delivery_enabled: true, pickup_enabled: true, minimum_order_cents: 0, default_preparation_minutes: 30,
    public_menu_enabled: true, store_enabled: storeEnabled, updated_at: new Date(now).toISOString(),
    inventory_mode: mode === 'counting' ? 'enforced' : mode, inventory_cutover_id: mode === 'counting' ? id(20) : null,
  } }))
  await page.route('**/rest/v1/categories?**', route => {
    expect(new URL(route.request().url()).searchParams.get('restaurant_id')).toBe('eq.' + restaurantId)
    return route.fulfill({ json: [pantry, drinks] })
  })
  await page.route(/\/rest\/v1\/(products|rpc\/search_admin_products)\?/, route => {
    const request = route.request()
    const { pathname, searchParams: params } = new URL(request.url())
    expect(request.method()).toBe('GET')
    expect(params.get('order')).toBe('sort_order.asc,id.asc')
    const withStock = params.get('select')?.includes('inventory_balances(')
    if (mode !== 'enforced') expect(withStock).toBe(false)
    if (pathname.endsWith('/search_admin_products')) {
      expect(params.get('p_restaurant_id')).toBe(restaurantId)
    } else {
      expect(params.get('restaurant_id')).toBe('eq.' + restaurantId)
      expect(params.get('deleted_at')).toBe('is.null')
    }
    const search = normalize(params.get('p_search') ?? '')
    const key = params.get('id')
    const ids = key?.startsWith('in.(') ? new Set(key.slice(4, -1).split(',')) : null
    const matching = rows.filter(row => {
      if (ids && !ids.has(row.id)) return false
      if (params.has('category_id') && params.get('category_id') !== 'eq.' + row.category_id) return false
      if (params.has('active') && params.get('active') !== 'eq.' + row.active) return false
      if (params.has('available') && params.get('available') !== 'eq.' + row.available) return false
      if (params.get('image_path') === 'is.null' && row.image_path) return false
      return normalize(row.name + ' ' + row.code).includes(search)
    })
    const offset = Number(params.get('offset') ?? 0)
    const limit = Number(params.get('limit') ?? 1000)
    const items = matching.slice(offset, offset + limit).map(row =>
      withStock ? row : { ...row, inventory_balances: undefined },
    )
    const range = items.length ? offset + '-' + (offset + items.length - 1) : '*'
    return route.fulfill({ json: items, headers: {
      'content-range': range + '/' + matching.length, 'access-control-expose-headers': 'content-range',
    } })
  })
  await page.goto(path)
  await expect(page.getByRole('heading', { name: 'Productos', exact: true, level: 1 })).toBeVisible()
  return {
    unexpected,
    search: page.getByRole('textbox', { name: 'Buscar productos' }),
    availability: page.getByRole('combobox', { name: 'Disponibilidad' }),
    toggle: page.getByRole('button', { name: /^Filtros/ }),
    stock: page.getByRole('checkbox', { name: 'Sin stock' }),
    clear: page.getByRole('button', { name: 'Limpiar filtros', exact: true }).first(),
    names: page.getByRole('article').getByRole('heading', { level: 2 }),
  }
}

test.describe('Productos del panel', () => {
  test.skip(Boolean(process.env.E2E_BASE_URL) || process.env.E2E_LIVE === '1', 'Solo usa comercios ficticios locales.')
  test.use({ timezoneId: 'Asia/Tokyo' })

  test('combina búsqueda, disponibilidad, categoría, vigencia y fotos antes de paginar', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1366, height: 768 })
    const ui = await openProducts(page, 'never_enabled')
    await ui.search.fill('cafe')
    await expect(ui.names.first()).toHaveText('Café vencido')
    await ui.availability.selectOption({ label: 'Disponibles' })
    await ui.toggle.click()
    await expect(ui.stock).toHaveCount(0)
    await page.getByRole('combobox', { name: 'Categoría' }).selectOption({ label: 'Almacén' })
    await page.getByRole('checkbox', { name: 'Oferta activa' }).check()
    await page.getByRole('checkbox', { name: 'Sin foto' }).check()
    await expect(page.getByText('51 productos', { exact: true })).toBeVisible()
    await expect(ui.names).toHaveCount(50)
    await expect(ui.names.first()).toHaveText('Café mayorista')
    await expect(ui.names.last()).toHaveText('Café tostado 49')
    await page.screenshot({ path: testInfo.outputPath('productos-escritorio.png') })
    await ui.toggle.click()
    await page.getByRole('button', { name: 'Siguiente', exact: true }).click()
    await expect(ui.names).toHaveText(['Café tostado 50'])
    await page.reload()
    await expect(ui.names).toHaveText(['Café tostado 50'])
    await expect(ui.search).toHaveValue('cafe')
    await expect(page.getByRole('link', { name: 'Actualizar precios' })).toHaveAttribute('href', /buscar=cafe/)
    await ui.search.fill('SKU-7')
    await expect(page.getByRole('heading', { name: 'Sin resultados' })).toBeVisible()
    await expect(ui.names).toHaveCount(0)
    await expect(ui.clear).toBeVisible()
    await ui.clear.click()
    await expect(ui.search).toHaveValue('')
    await expect(ui.availability.locator('option:checked')).toHaveText('Todos')
    await expect(ui.names.first()).toHaveText('Yerba reservada')
    expect(ui.unexpected).toEqual([])
  })

  test.describe('en celular', () => {
    test.use({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true })

    test('mantiene los filtros táctiles y las acciones completas cuando la tienda está desactivada', async ({ page }) => {
      const ui = await openProducts(page, 'never_enabled', false)
      await expect(ui.names.first()).toBeVisible()
      await expect(page.getByRole('button', { name: 'Ordenar ofertas' })).toHaveCount(0)
      await ui.toggle.tap()
      for (const name of ['Sin foto', 'Oferta activa']) {
        const label = page.locator('label').filter({ has: page.getByRole('checkbox', { name }) })
        expect(await label.evaluate(node => node.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44)
      }
      await ui.toggle.tap()
      await page.getByText('Más acciones', { exact: true }).tap()
      for (const name of ['Impresión para góndola', 'Descargar imágenes']) {
        await expect(page.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 })
      }
      await page.keyboard.press('Escape')
      await expect(page.getByText('Más acciones', { exact: true })).toBeFocused()
      expect(ui.unexpected).toEqual([])
    })

    test('separa reserva total, cero, oculto y disponibilidad manual', async ({ page }, testInfo) => {
      const ui = await openProducts(page, 'enforced')
      await ui.search.fill('Yerba')
      await expect(ui.names).toHaveCount(6)
      await ui.availability.selectOption({ label: 'Disponibles' })
      await expect(ui.names).toHaveText(['Yerba sin seguimiento', 'Yerba tradicional'])
      await ui.availability.selectOption({ label: 'No disponibles' })
      await expect(ui.names).toHaveCount(4)
      const row = (name: string) => page.getByRole('article').filter({ has: page.getByRole('heading', { name }) })
      await expect(row('Yerba suave')).toContainText('No disponible')
      await expect(row('Yerba compuesta')).toContainText('Oculto')
      await ui.toggle.tap()
      await ui.stock.check()
      await expect(ui.names).toHaveText(['Yerba reservada', 'Yerba agotada'])
      await expect(row('Yerba reservada')).toContainText('Sin stock')
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await page.screenshot({ path: testInfo.outputPath('productos-movil-filtros.png') })
      await ui.toggle.tap()
      await expect(ui.clear).toBeVisible()
      await expect(ui.names).toHaveText(['Yerba reservada', 'Yerba agotada'])
      await page.screenshot({ path: testInfo.outputPath('productos-movil.png') })
      await ui.clear.tap()
      await expect(ui.search).toHaveValue('')
      await expect(ui.names).toHaveCount(50)
      expect(ui.unexpected).toEqual([])
    })

    for (const mode of ['paused', 'counting'] as const) {
      test('omite el filtro de stock durante ' + (mode === 'paused' ? 'la pausa' : 'el recuento'), async ({ page }) => {
        const ui = await openProducts(page, mode)
        await ui.toggle.click()
        await expect(page.getByRole('checkbox', { name: 'Sin foto' })).toBeVisible()
        await expect(ui.stock).toHaveCount(0)
        expect(ui.unexpected).toEqual([])
      })
    }
  })
})
