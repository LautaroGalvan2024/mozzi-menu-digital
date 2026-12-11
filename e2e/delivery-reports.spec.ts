import { expect, test } from '@playwright/test'
import { firstCommerce, pending, reportsAppOrigin, reportsBackend, reportsFixture, reportsProductionSmoke, secondCommerce } from './delivery-reports-fixture'

if (reportsProductionSmoke && (process.env.E2E_BASE_URL !== reportsAppOrigin || process.env.E2E_LIVE === '1')) {
  throw new Error('Reports smoke only permits the canonical deployed frontend and synthetic data.')
}
if (reportsProductionSmoke) test.use({ serviceWorkers: 'block' })

test.describe('Reportes de entregas', () => {
  test.skip(!reportsProductionSmoke && (Boolean(process.env.E2E_BASE_URL) || process.env.E2E_LIVE === '1'), 'Usa datos ficticios con salida restringida.')
  test.use({ timezoneId: 'UTC' })

  for (const viewport of [{ name: 'desktop', width: 1440, height: 1040 }, { name: 'mobile', width: 390, height: 844 }]) {
    test(`${viewport.name}: desde el panel, sin desborde ni escrituras`, async ({ page }, testInfo) => {
      const state = await reportsFixture(page)
      await page.setViewportSize(viewport)
      await page.goto('/admin')
      await expect(page.getByRole('heading', { name: 'Resumen', exact: true })).toBeVisible()
      if (viewport.name === 'mobile') await page.getByRole('button', { name: 'Abrir navegación' }).click()
      const nav = page.getByRole('navigation', { name: 'Administración' })
      await nav.getByRole('link', { name: 'Reportes', exact: true }).click()
      await expect(page.getByRole('heading', { name: 'Reportes', exact: true, level: 1 })).toBeVisible()
      await expect(page.getByRole('navigation', { name: 'Ubicación en el panel' })).toContainText('Reportes')
      await expect(page.getByText(/1\.613\.000/).first()).toBeVisible()
      await expect(page.getByText('Yerba mate', { exact: true })).toBeVisible()
      await expect(page.getByText(/YER-500/).first()).toBeVisible()
      await expect(page.getByText(pending.customer, { exact: true })).toBeVisible()
      await expect(page.getByRole('link', { name: /Reservas para revisar/i })).toHaveAttribute('href', /\/admin\/pedidos\?reservas=revisar/)
      expect(state.reports[0]).toEqual({ p_restaurant_id: firstCommerce, p_from: '2026-12-01', p_to: '2026-12-07' })
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await page.screenshot({ path: testInfo.outputPath(`${viewport.name}.png`), fullPage: true, animations: 'disabled' })
      await page.getByText('Ver importes por día', { exact: true }).click()
      const table = page.getByRole('table', { name: 'Evolución del importe entregado en ARS' })
      await expect(table.getByRole('row')).toHaveCount(8)
      await expect(table.getByRole('cell', { name: /156\.000/ })).toBeVisible()
      await page.getByRole('link', { name: 'Por atender', exact: true }).click()
      await expect(page).toHaveURL(/#por-atender$/)
      await expect(page.getByRole('heading', { name: 'Por atender', exact: true })).toBeInViewport()
      expect(state.unexpected).toEqual([])
      expect(state.failures).toEqual([])
    })
  }

  test('períodos locales, base de comparación cero y rango vacío sin alterar los pendientes', async ({ page }) => {
    const state = await reportsFixture(page)
    await page.goto('/admin/reportes')
    await expect(page.getByText(pending.customer)).toBeVisible()
    const attentionBefore = [...state.attention]
    await page.getByRole('button', { name: 'Últimos 30 días', exact: true }).click()
    await expect.poll(() => state.reports.at(-1)).toEqual({ p_restaurant_id: firstCommerce, p_from: '2026-11-08', p_to: '2026-12-07' })
    await expect(page.getByText(/2\.805\.500/).first()).toBeVisible()
    await expect(page.getByRole('main')).not.toContainText('%')
    await expect(page.getByRole('main')).not.toContainText(/NaN|Infinity|∞/)
    await page.getByRole('button', { name: 'Personalizado', exact: true }).click()
    const alreadyRequested = state.reports.length
    await page.getByLabel('Desde', { exact: true }).fill('2026-12-09')
    await expect(page.getByRole('button', { name: 'Aplicar', exact: true })).toBeDisabled()
    await expect(page.getByRole('status')).toContainText('anterior o igual')
    expect(state.reports).toHaveLength(alreadyRequested)
    await page.getByLabel('Desde', { exact: true }).fill('2026-11-01')
    await page.getByLabel('Hasta', { exact: true }).fill('2026-11-03')
    await page.getByRole('button', { name: 'Aplicar', exact: true }).click()
    await expect.poll(() => state.reports.at(-1)).toEqual({ p_restaurant_id: firstCommerce, p_from: '2026-11-01', p_to: '2026-11-03' })
    await expect(page.getByText('Yerba mate', { exact: true })).toHaveCount(0)
    await expect(page.getByText(/Sin unidades de productos entregadas/i)).toBeVisible()
    await expect(page.getByText(/Sin entregas en ARS/i)).toBeVisible()
    await expect(page.getByText(/1\.613\.000/)).toHaveCount(0)
    expect(state.attention).toEqual(attentionBefore)
    await expect(page.getByText(pending.customer)).toBeVisible()
    await expect(page.getByRole('main')).not.toContainText(/NaN|Infinity|∞/)
    await page.getByRole('button', { name: 'Últimos 7 días', exact: true }).click()
    await expect(page.getByText('Yerba mate', { exact: true })).toBeVisible()
    expect(state.unexpected).toEqual([])
    expect(state.failures).toEqual([])
  })

  test('los pendientes de hoy, futuros y sin fecha permiten abrir el detalle existente', async ({ page }) => {
    const state = await reportsFixture(page)
    await page.goto('/admin/reportes')
    const today = page.getByRole('button', { name: /Para coordinar hoy/i })
    await expect(today).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByText(pending.customer)).toBeVisible()
    await expect(page.getByText('vencido', { exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: /Próximas entregas/i }).click()
    await expect(page.getByText('Autoservicio La Estación')).toBeVisible()
    await page.getByRole('button', { name: /Sin fecha estimada/i }).click()
    await expect(page.getByText('Proveeduría del Sur')).toBeVisible()
    const detailLink = page.locator(`a[href="/admin/pedidos/${pending.id}"]`)
    if (!(await detailLink.isVisible())) await today.click()
    await detailLink.click()
    await expect(page).toHaveURL('/admin/pedidos/' + pending.id)
    await expect(page.getByRole('heading', { name: pending.number, exact: true })).toBeVisible()
    expect(state.unexpected).toEqual([])
    expect(state.failures).toEqual([])
  })

  test('al cambiar de comercio, el gestor ve sus productos y los accesos de su comercio sin stock', async ({ page }) => {
    const state = await reportsFixture(page)
    await page.goto('/admin/reportes')
    await expect(page.getByText('Yerba mate', { exact: true })).toBeVisible()
    await page.getByLabel('Tu comercio', { exact: true }).selectOption(secondCommerce)
    await expect(page.getByText('Dulce de membrillo', { exact: true })).toBeVisible()
    await expect(page.getByText('Yerba mate', { exact: true })).toHaveCount(0)
    await expect(page.getByText(pending.customer)).toHaveCount(0)
    await expect(page.getByRole('link', { name: /Reservas para revisar/i })).toHaveCount(0)
    await expect(page.getByRole('navigation', { name: 'Administración' }).getByRole('link', { name: 'Reportes' })).toHaveAttribute('aria-current', 'page')
    expect(state.reports.at(-1)?.p_restaurant_id).toBe(secondCommerce)
    expect(state.attention.at(-1)?.p_restaurant_id).toBe(secondCommerce)
    expect(state.unexpected).toEqual([])
    expect(state.failures).toEqual([])
  })

  test('los pedidos sin fecha se paginan sin modificar el período ni descargar la lista completa', async ({ page }) => {
    const state = await reportsFixture(page)
    const offsets: number[] = []
    const undated = Array.from({ length: 12 }, (_, i) => ({
      ...pending, id: `48000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
      number: 'P-' + (i + 1), customer: 'Cliente de prueba ' + (i + 1), estimatedDate: null,
    }))
    await page.route(`${reportsBackend}/rest/v1/rpc/get_delivery_attention`, route => {
      const args = route.request().postDataJSON()
      if (args.p_group !== 'undated') return route.fallback()
      expect(args.p_restaurant_id).toBe(firstCommerce)
      offsets.push(args.p_offset)
      return route.fulfill({ json: { today: '2026-12-07', count: undated.length, rows: undated.slice(args.p_offset, args.p_offset + 10) } })
    })
    await page.goto('/admin/reportes')
    await page.getByRole('button', { name: /Sin fecha estimada/ }).click()
    await expect(page.getByText('Cliente de prueba 1', { exact: true })).toBeVisible()
    await expect(page.getByText('Cliente de prueba 11', { exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: 'Siguiente' }).click()
    await expect(page.getByText('Cliente de prueba 11', { exact: true })).toBeVisible()
    await expect(page.getByText('Cliente de prueba 1', { exact: true })).toHaveCount(0)
    expect(offsets).toEqual([0, 10])
    expect(state.reports).toHaveLength(1)
    expect(state.unexpected).toEqual([])
  })

  test('una sesión anónima que entra por URL vuelve al acceso antes de consultar los reportes', async ({ page }) => {
    const state = await reportsFixture(page, 'anonymous')
    await page.goto('/admin/reportes')
    await expect(page).toHaveURL(/\/login\?returnTo=/)
    expect(state.reports).toEqual([])
    expect(state.attention).toEqual([])
    expect(state.unexpected).toEqual([])
  })

  test('muestra importes por moneda y conserva la cantidad total de entregas', async ({ page }) => {
    await reportsFixture(page)
    await page.route(`${reportsBackend}/rest/v1/rpc/get_delivery_report`, route => route.fulfill({ json: {
      from: '2026-12-01', to: '2026-12-07', previousFrom: '2026-11-24', previousTo: '2026-11-30',
      timezone: 'America/Argentina/Cordoba', bucket: 'day',
      current: { deliveries: 3, amounts: [
        { currency: 'ARS', amountCents: '12345600', deliveries: 2 },
        { currency: 'USD', amountCents: '12550', deliveries: 1 },
      ] },
      previous: { deliveries: 0, amounts: [] },
      series: [{ from: '2026-12-07', to: '2026-12-07', currency: 'ARS', amountCents: '12345600' },
        { from: '2026-12-07', to: '2026-12-07', currency: 'USD', amountCents: '12550' }],
      products: [{ name: 'Harina de maíz', sku: 'HMA-500', variant: {}, units: 24 }],
    } }))
    await page.goto('/admin/reportes')
    const summary = page.getByRole('region', { name: /Indicadores de entregas/ })
    await expect(summary).toContainText('123.456')
    await page.getByLabel('Moneda de los importes').selectOption('USD')
    await expect(summary).toContainText('125,50')
    await expect(summary).not.toContainText('123.456')
    await expect(summary.getByText('3', { exact: true })).toBeVisible()
  })

  test('un error de lectura del período conserva la lista de coordinación y permite reintentar', async ({ page }) => {
    const state = await reportsFixture(page)
    const endpoint = `${reportsBackend}/rest/v1/rpc/get_delivery_report`
    await page.route(endpoint, route => route.fulfill({ status: 403, json: { code: '42501', message: 'DELIVERY_REPORT_FORBIDDEN' } }))
    await page.goto('/admin/reportes')
    await expect(page.getByRole('alert')).toContainText('No se pudieron cargar las entregas')
    await expect(page.getByText(pending.customer)).toBeVisible()
    await page.unroute(endpoint)
    await page.getByRole('button', { name: /reintentar/i }).click()
    await expect(page.getByText('Yerba mate', { exact: true })).toBeVisible()
    expect(state.unexpected).toEqual([])
    expect(state.failures).toEqual([])
  })

  test('separa tiempos, cobros comprobados y pendientes actuales por zona', async ({ page }) => {
    const state = await reportsFixture(page)
    await page.goto('/admin/reportes')
    const operations = page.getByRole('region', { name: 'Operación de la tienda' })
    await expect(operations.getByText('20 min', { exact: true })).toBeVisible()
    await expect(operations.getByText('2 h', { exact: true })).toBeVisible()
    await expect(operations).toContainText('5 de 6 casos con tiempos válidos')
    await expect(operations).toContainText('3 de 4 casos con tiempos válidos')
    await expect(operations).toContainText(/ARS.*12\.340,00/)
    await expect(operations).toContainText(/USD.*0,00/)
    await expect(operations).toContainText('CLP · No aplica')
    await expect(operations).toContainText('EUR · Sin registro')
    const coordination = page.getByRole('region', { name: 'Entregas pendientes por zona' })
    await expect(coordination).toContainText('Zona Norte · 3 pedidos')
    await expect(coordination).toContainText('2 con estimación · 1 sin estimación')
    await expect(coordination).toContainText('Fecha acordada no registrada')
    await expect(coordination).not.toContainText(pending.customer)
    const shortages = page.getByRole('region', { name: 'Faltantes registrados en preparación' })
    await expect(shortages).toContainText('Yerba de prueba · YER-FALTA')
    await expect(page.getByText(/1\/3 preparados.*1 con faltante/)).toBeVisible()
    await expect(page.getByRole('link', { name: 'Exportar CSV desde Pedidos' })).toHaveAttribute('href', '/admin/pedidos')
    expect(state.unexpected).toEqual([])
    expect(state.failures).toEqual([])
  })
})
