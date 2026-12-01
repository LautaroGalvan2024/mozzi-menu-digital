import { expect, test, type Page } from '@playwright/test'
import { offerOrderFixture, restaurantId } from './offer-order-fixture'

const path = '/admin/catalogo/productos'
const categoryId = '36000000-0000-4000-8000-000000000003'
type PriceState = { basePriceCents: number; promotionalPriceCents: number | null; promotionStartsAt: string | null; promotionEndsAt: string | null }
type FakeReceipt = { operationId: string; status: 'applied' | 'conflict'; updated: number; unchanged: number; conflicts: { id: string; name: string; reason: string }[]; replayed: boolean }

async function catalogFixture(page: Page) {
  const { unexpected } = await offerOrderFixture(page)
  const rows = Array.from({ length: 542 }, (_, i) => ({
    id: '36300000-0000-4000-8000-' + String(i + 1).padStart(12, '0'),
    code: 'SKU-' + (i + 1), name: (i < 525 ? 'Harina ' : 'Azúcar ') + String(i + 1).padStart(3, '0'),
    price: { basePriceCents: 10000, promotionalPriceCents: i % 3 ? null : 8000, promotionStartsAt: null, promotionEndsAt: null } as PriceState,
    threshold: i % 3 === 0 ? 7000 : null, pack4: i % 3 === 1 ? 35000 : null,
  }))
  const receipts = new Map<string, FakeReceipt>()
  const control = { loseResponse: false, disconnectBeforeWrite: false, conflict: false, writes: 0, sentIds: [] as string[], checked: 0 }
  await page.route('**/rest/v1/categories?**', route => route.fulfill({ json: [{ id: categoryId, name: 'Almacén' }] }))
  await page.route('**/rest/v1/products?**', async route => {
    const url = new URL(route.request().url())
    if (!['id', 'id,code,name,base_price_cents,promotional_price_cents'].includes(url.searchParams.get('select') ?? '')) return route.fallback()
    expect(url.searchParams.get('restaurant_id')).toBe('eq.' + restaurantId)
    expect(url.searchParams.get('deleted_at')).toBe('is.null')
    const term = url.searchParams.get('or')?.match(/name\.ilike\.%(.+?)%/)?.[1]?.toLowerCase() ?? ''
    let matching = rows.filter(row => (row.name + row.code).toLowerCase().includes(term))
    const promotion = url.searchParams.get('promotional_price_cents')
    if (promotion) matching = matching.filter(row => (row.price.promotionalPriceCents === null) === (promotion === 'is.null'))
    const cursor = url.searchParams.get('id')?.replace('gt.', '')
    if (cursor) matching = matching.filter(row => row.id > cursor)
    const offset = Number(url.searchParams.get('offset') ?? 0)
    const limit = Number(url.searchParams.get('limit') ?? 1000)
    const items = matching.slice(offset, offset + limit).map(row => ({
      id: row.id, code: row.code, name: row.name, base_price_cents: row.price.basePriceCents, promotional_price_cents: row.price.promotionalPriceCents,
    }))
    return route.fulfill({ json: items, headers: { 'content-range': `${offset}-${offset + items.length - 1}/${matching.length}`, 'access-control-expose-headers': 'content-range' } })
  })
  await page.route('**/rpc/preview_catalog_price_change', async route => {
    const request = route.request().postDataJSON()
    expect(request.p_restaurant_id).toBe(restaurantId)
    const items = (request.p_product_ids as string[]).map(key => {
      const product = rows.find(row => row.id === key)!
      const before = product.price
      const action = request.p_action
      if (action.target) {
        const quantity = action.target === 'threshold' ? 6 : action.quantity
        const amount = action.target === 'threshold' ? product.threshold : quantity === 4 ? product.pack4 : null
        const previous = { ...before, quantity, quantityPriceCents: amount }
        return {
          id: key, name: product.name, code: product.code, before: previous,
          after: amount === null ? null : { ...previous, quantityPriceCents: action.value },
          error: amount === null ? 'El producto no tiene la tarifa elegida.' : null, hasQuantityPricing: amount !== null,
        }
      }
      const after = { ...before }
      if (action.kind === 'base_increase_percent') after.basePriceCents = Math.round(before.basePriceCents * (1 + action.value / 100))
      if (action.kind === 'base_set') after.basePriceCents = action.value
      if (action.kind === 'promo_dates') { after.promotionStartsAt = action.startsAt; after.promotionEndsAt = action.endsAt }
      const error = after.promotionalPriceCents !== null && after.promotionalPriceCents > after.basePriceCents ? 'La oferta supera el nuevo precio habitual.' : null
      return { id: key, name: product.name, code: product.code, before, after: error ? null : after, error, hasQuantityPricing: key === rows[0]!.id }
    })
    const invalid = items.filter(row => row.error).length
    return route.fulfill({ json: { token: JSON.stringify(request.p_action), items, changed: items.length - invalid, unchanged: 0, invalid } })
  })
  await page.route('**/rpc/apply_catalog_price_change', async route => {
    const body = route.request().postDataJSON()
    expect(body.p_restaurant_id).toBe(restaurantId)
    expect(JSON.stringify(body.p_action)).toBe(body.p_token)
    if (control.disconnectBeforeWrite) return route.abort('internetdisconnected')
    const saved = receipts.get(body.p_operation_id)
    if (saved) return route.fulfill({ json: { ...saved, replayed: true } })
    const ids: string[] = body.p_product_ids
    control.sentIds = ids
    const result: FakeReceipt = {
      operationId: body.p_operation_id, status: control.conflict ? 'conflict' : 'applied',
      updated: control.conflict ? 0 : ids.length, unchanged: 0, replayed: false,
      conflicts: control.conflict ? [{ id: ids[0]!, name: rows.find(row => row.id === ids[0])!.name, reason: 'El precio cambió después de la revisión.' }] : [],
    }
    if (!control.conflict) {
      control.writes++
      for (const row of rows.filter(row => ids.includes(row.id))) {
        if (body.p_action.kind === 'base_increase_percent') row.price.basePriceCents = Math.round(row.price.basePriceCents * (1 + body.p_action.value / 100))
        if (body.p_action.kind === 'base_set') {
          if (body.p_action.target === 'threshold') row.threshold = body.p_action.value
          else if (body.p_action.target === 'bundle' && body.p_action.quantity === 4) row.pack4 = body.p_action.value
          else row.price.basePriceCents = body.p_action.value
        }
      }
    }
    receipts.set(body.p_operation_id, result)
    if (control.loseResponse) return route.abort('timedout')
    return route.fulfill({ json: result })
  })
  await page.route('**/rpc/get_catalog_price_change_result', async route => {
    control.checked++
    return route.fulfill({ body: JSON.stringify(receipts.get(route.request().postDataJSON().p_operation_id) ?? null), contentType: 'application/json' })
  })
  return { rows, control, unexpected }
}

test.describe('edición masiva del catálogo', () => {
  test.skip(Boolean(process.env.E2E_BASE_URL) || process.env.E2E_LIVE === '1', 'Solo usa el catálogo ficticio local.')
  for (const mobile of [false, true]) {
    test.describe(mobile ? 'celular' : 'escritorio', () => {
      test.use({ viewport: mobile ? { width: 390, height: 844 } : { width: 1366, height: 768 }, isMobile: mobile, hasTouch: mobile })
      test('revisa un filtro de varias páginas y recupera el envío después de perder la respuesta', async ({ page }, testInfo) => {
        const { rows, control, unexpected } = await catalogFixture(page)
        await page.goto(path)
        await page.getByRole('link', { name: 'Actualizar precios' }).click()
        await expect(page.getByText('542 resultados', { exact: true })).toBeVisible()
        await page.getByRole('button', { name: 'Seleccionar esta página' }).click()
        await expect(page.getByText('25 seleccionados')).toBeVisible()
        await page.getByRole('searchbox').fill('Harina')
        await expect(page.getByText('525 resultados', { exact: true })).toBeVisible()
        await expect(page.getByText('0 seleccionados')).toBeVisible()
        await page.getByRole('button', { name: 'Seleccionar todos los resultados' }).click()
        await expect(page.getByText('525 seleccionados')).toBeVisible()
        await page.getByRole('navigation', { name: 'Páginas de selección' }).getByRole('button', { name: 'Siguiente' }).click()
        await page.getByRole('checkbox', { name: /Seleccionar Harina 026/ }).uncheck()
        await page.getByRole('button', { name: 'Elegir el cambio' }).click()
        await page.getByLabel('¿Qué precio querés modificar?').selectOption('base')
        await page.getByLabel('Tipo de cambio').selectOption('base_increase_percent')
        await page.getByLabel('Porcentaje (%)').fill('10')
        await page.getByRole('button', { name: 'Ver vista previa' }).click()
        await expect(page.getByText('524 con cambios · 0 sin cambios')).toBeVisible()
        await expect(page.locator('.bulk-price-compare-row')).toHaveCount(25)
        await expect(page.locator('.bulk-price-compare-row').first()).toContainText(/110,00/)
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
        await page.screenshot({ path: testInfo.outputPath('revision.png') })
        control.loseResponse = true
        await page.getByRole('button', { name: 'Aplicar cambios a 524 productos' }).click()
        await expect(page.getByRole('button', { name: 'Consultar resultado' })).toBeVisible()
        await page.reload()
        await expect(page.getByText('Cambios guardados.')).toBeVisible()
        await expect(page.getByText(/524 actualizados/)).toBeVisible()
        expect(control.checked).toBeGreaterThan(0)
        expect(control.writes).toBe(1)
        expect(new Set(control.sentIds)).toEqual(new Set(rows.filter((_, i) => i < 525 && i !== 25).map(row => row.id)))
        expect(rows[25]!.price.basePriceCents).toBe(10000)
        expect(rows[0]!.price.basePriceCents).toBe(11000)
        expect(rows[541]!.price.basePriceCents).toBe(10000)
        expect(unexpected).toEqual([])
      })
    })
  }
  test('una consulta sin resultado permite reenviar únicamente el pedido original', async ({ page }) => {
    const { control } = await catalogFixture(page)
    await page.goto(path + '/actualizar-precios')
    await page.getByRole('checkbox', { name: /Seleccionar Harina 001/ }).check()
    await page.getByRole('button', { name: 'Elegir el cambio' }).click()
    await page.getByLabel('¿Qué precio querés modificar?').selectOption('base')
    await page.getByLabel('Tipo de cambio').selectOption('base_set')
    await page.getByLabel('Importe (ARS)').fill('1.250,50')
    await page.getByRole('button', { name: 'Ver vista previa' }).click()
    control.disconnectBeforeWrite = true
    const first = page.waitForRequest('**/rpc/apply_catalog_price_change')
    await page.getByRole('button', { name: 'Aplicar cambios a 1 producto' }).click()
    const original = (await first).postDataJSON()
    await expect(page.getByRole('button', { name: 'Reenviar la misma operación' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Consultar resultado' }).click()
    control.disconnectBeforeWrite = false
    const second = page.waitForRequest('**/rpc/apply_catalog_price_change')
    await page.getByRole('button', { name: 'Reenviar la misma operación' }).click()
    expect((await second).postDataJSON()).toEqual(original)
    await expect(page.getByText('Cambios guardados.')).toBeVisible()
    expect(control.writes).toBe(1)
  })
  test('permite excluir ofertas inválidas y volver a revisar un conflicto sin repetir el cambio', async ({ page }) => {
    const { control } = await catalogFixture(page)
    await page.goto(path + '/actualizar-precios')
    await page.getByRole('button', { name: 'Seleccionar esta página' }).click()
    await page.getByRole('button', { name: 'Elegir el cambio' }).click()
    await page.getByLabel('¿Qué precio querés modificar?').selectOption('base')
    await page.getByLabel('Tipo de cambio').selectOption('base_set')
    await page.getByLabel('Importe (ARS)').fill('70,50')
    await page.getByRole('button', { name: 'Ver vista previa' }).click()
    await expect(page.getByRole('button', { name: 'Aplicar cambios a 16 productos' })).toBeDisabled()
    await page.getByLabel('Ver solo los productos para corregir').check()
    await expect(page.locator('.bulk-price-compare-row')).toHaveCount(9)
    await page.getByRole('button', { name: 'Excluir 9 y volver a revisar' }).click()
    await expect(page.getByText(/9 excluidos en la revisión/)).toBeVisible()
    control.conflict = true
    await page.getByRole('button', { name: 'Aplicar cambios a 16 productos' }).click()
    await expect(page.getByText('Se canceló el cambio completo.')).toBeVisible()
    await page.getByRole('button', { name: 'Revisar los valores actuales' }).click()
    await expect(page.getByLabel('Importe (ARS)')).toHaveValue('70.5')
    expect(control.writes).toBe(0)
  })

  for (const target of ['threshold', 'bundle'] as const) {
    test(`revisa el importe ${target === 'threshold' ? 'por unidad desde el mínimo' : 'total del pack'} y conserva precios y reglas ajenos`, async ({ page }) => {
      const { rows, control } = await catalogFixture(page)
      await page.goto(path + '/actualizar-precios')
      await page.getByRole('checkbox', { name: /Seleccionar Harina 001/ }).check()
      await page.getByRole('checkbox', { name: /Seleccionar Harina 002/ }).check()
      await page.getByRole('button', { name: 'Elegir el cambio' }).click()
      await page.getByLabel('¿Qué precio querés modificar?').selectOption(target)
      if (target === 'bundle') await page.getByLabel('Unidades por pack').selectOption('4')
      await page.getByLabel('Tipo de cambio').selectOption('base_set')
      await page.getByLabel('Importe (ARS)').fill(target === 'threshold' ? '65,50' : '320,50')
      await page.getByRole('button', { name: 'Ver vista previa' }).click()
      await expect(page.getByRole('button', { name: 'Aplicar cambios a 1 producto' })).toBeDisabled()
      await page.getByRole('button', { name: 'Excluir 1 y volver a revisar' }).click()
      const item = page.locator('.bulk-price-compare-row')
      await expect(item).toHaveCount(1)
      await expect(item).toContainText(target === 'threshold' ? 'Por unidad desde 6 unidades' : 'Total por 4 unidades')
      await expect(item).toContainText(target === 'threshold' ? '65,50' : '320,50')
      await page.getByRole('button', { name: 'Aplicar cambios a 1 producto' }).click()
      await expect(page.getByText('Cambios guardados.')).toBeVisible()
      expect(control.writes).toBe(1)
      expect(rows[0]!.price.basePriceCents).toBe(10000)
      expect(rows[0]!.price.promotionalPriceCents).toBe(8000)
      expect(rows[1]!.price.basePriceCents).toBe(10000)
      expect(rows[1]!.price.promotionalPriceCents).toBe(null)
      expect(rows[0]!.threshold).toBe(target === 'threshold' ? 6550 : 7000)
      expect(rows[1]!.pack4).toBe(target === 'bundle' ? 32050 : 35000)
    })
  }
})
