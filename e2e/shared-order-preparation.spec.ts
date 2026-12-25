import { expect, test, type Page } from '@playwright/test'
import { disabledStageOneFeatures } from './stage-one-fixture'

const productionSmoke = process.env.E2E_SHARED_PREP_PRODUCTION === '1'
const appOrigin = 'https://www.mozzi-comercio.online'
const backend = new URL(productionSmoke ? 'https://supabase.mozzi-comercio.online' : 'https://e2e.invalid')
const socketOrigin = backend.origin.replace('https:', 'wss:')
const sessionKey = `sb-${backend.hostname.split('.')[0]}-auth-token`
const orderListPath = '/admin/pedidos'

if (productionSmoke && (process.env.E2E_BASE_URL?.trim() !== appOrigin || process.env.E2E_LIVE === '1')) {
  throw new Error('The shared preparation production smoke requires the canonical production URL with live API access disabled.')
}
if (productionSmoke) {
  test.use({ serviceWorkers: 'block', launchOptions: { args: ['--disable-background-networking', '--dns-prefetch-disable', '--no-pings'] } })
}

const id = (number: number) => `37000000-0000-4000-8000-${String(number).padStart(12, '0')}`
const date = new Date().toISOString()
const firstStore = {
  id: id(1), name: 'Casa de Insumos', trade_name: 'Casa de Insumos', slug: 'casa-de-insumos',
  status: 'active', description: '', whatsapp_phone_e164: '+5493492123456', address: 'San Martín 123',
  city: 'Rafaela', timezone: 'America/Argentina/Cordoba', currency_code: 'ARS', locale: 'es-AR',
  logo_path: null, cover_path: null, primary_color: '#4338ca', secondary_color: '#e0e7ff',
  delivery_enabled: true, pickup_enabled: true, minimum_order_cents: 0, default_preparation_minutes: 30,
  public_menu_enabled: true, store_enabled: true, updated_at: date,
}
const secondStore = { ...firstStore, id: id(2), name: 'Negocio Vecino', trade_name: 'Negocio Vecino', slug: 'negocio-vecino' }
const firstOperator = id(10)
const secondOperator = id(11)

function makeOrder(number: number, restaurantId: string, tracked: boolean) {
  return {
    id: id(number), restaurant_id: restaurantId, action_id: id(100 + number),
    display_number: `PED-${number}`, status: tracked ? 'generated' : 'accepted', channel: 'store',
    checkout_mode: 'whatsapp', payment_status: 'unpaid', inventory_tracked: tracked, inventory_outcome: 'none',
    customer_name: 'Cliente de prueba', customer_phone: '+5493492789012', fulfillment_type: 'pickup',
    delivery_address: null, delivery_city: null, delivery_neighborhood: null, delivery_floor: null,
    delivery_apartment: null, delivery_reference: null, customer_notes: null,
    payment_method_id: id(3), payment_method_name_snapshot: 'Transferencia', payment_transfer_alias_snapshot: null,
    payment_account_holder_snapshot: null, payment_bank_name_snapshot: null, payment_instructions_snapshot: null,
    subtotal_cents: 170000, discount_cents: 0, surcharge_cents: 0, delivery_fee_cents: 0, total_cents: 170000, currency_code: 'ARS',
    whatsapp_opened_at: null, accepted_by: tracked ? null : firstOperator, accepted_at: tracked ? null : date,
    completed_at: null, cancelled_at: null, cancel_reason: null, created_at: date, updated_at: date,
  }
}

function fixture() {
  const tracked = makeOrder(20, firstStore.id, true)
  const untracked = makeOrder(21, secondStore.id, false)
  const orders = [tracked, untracked]
  const initial = (orderId: string) => ({
    orderItemId: id(orderId === tracked.id ? 30 : 31),
    state: 'pending', revision: 0, updatedAt: null as string | null, updatedBy: null as string | null,
  })
  const progress = new Map(orders.map(order => [order.id, initial(order.id)]))
  const enabledStores = new Set([firstStore.id])
  const writes: Array<{ actor: string; name: string; body: Record<string, unknown> }> = []
  const unexpected: string[] = []
  let staleOperator: string | null = null
  let readError = false

  async function signIn(page: Page, userId: string) {
    if (productionSmoke) {
      // Provider calls below terminate in page routes. The context denies all
      // other traffic, including navigation from any new page in this context.
      await page.context().route('**/*', async route => {
        const request = route.request()
        const url = new URL(request.url())
        const frontendPath = url.pathname === orderListPath
          || orders.some(order => url.pathname === `${orderListPath}/${order.id}`)
          || ['/assets/', '/brand/', '/fonts/'].some(prefix => url.pathname.startsWith(prefix))
          || ['/favicon.png', '/icons.svg'].includes(url.pathname)
        if (url.origin === appOrigin && request.method() === 'GET' && frontendPath) {
          const response = await route.fetch({ maxRedirects: 0 })
          if (response.status() < 300 || response.status() >= 400) return route.fulfill({ response })
        }
        unexpected.push(`${request.method()} ${url.origin}${url.pathname}`)
        return route.abort()
      })
      await page.context().routeWebSocket('**/*', socket => {
        const url = new URL(socket.url())
        if (url.origin !== socketOrigin || url.pathname !== '/realtime/v1/websocket') unexpected.push(`WebSocket ${url.origin}${url.pathname}`)
        socket.close()
      })
    } else {
      await page.routeWebSocket(`${socketOrigin}/**`, socket => socket.close())
    }

    const user = { id: userId, aud: 'authenticated', role: 'authenticated', email: 'operador@example.invalid', app_metadata: {}, user_metadata: {}, factors: [], created_at: date }
    const expiresAt = Math.floor(Date.now() / 1000) + 3600
    const token = [
      Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'),
      Buffer.from(JSON.stringify({ sub: userId, aud: 'authenticated', role: 'authenticated', aal: 'aal1', exp: expiresAt })).toString('base64url'),
      Buffer.from('isolated-test').toString('base64url'),
    ].join('.')
    const memberships = (userId === firstOperator ? [firstStore] : [firstStore, secondStore])
      .map((restaurant, index) => ({ id: id(40 + index), restaurant_id: restaurant.id, restaurants: restaurant, role: userId === firstOperator ? 'restaurant_admin' : 'order_manager', status: 'active' }))
    await page.addInitScript(({ session, selected, key }) => {
      localStorage.setItem(key, JSON.stringify(session))
      if (!localStorage.getItem('mozzi:selected-restaurant')) localStorage.setItem('mozzi:selected-restaurant', selected)
    }, { session: { access_token: token, refresh_token: 'test-refresh', expires_in: 3600, expires_at: expiresAt, token_type: 'bearer', user }, selected: firstStore.id, key: sessionKey })
    await page.route(`${backend.origin}/**`, async route => {
      const request = route.request()
      const url = new URL(request.url())
      const endpoint = url.pathname
      const readable = (restaurantId: string) => memberships.some(row => row.restaurant_id === restaurantId)
      let response: unknown
      if (request.method() === 'POST' && endpoint.startsWith('/rest/v1/rpc/')) {
        const name = endpoint.split('/').at(-1)!
        const body = request.postDataJSON()
        const storeId = body.p_restaurant_id as string
        const order = orders.find(candidate => candidate.id === body.p_order_id)
        if (name === 'get_actor_authorization') {
          response = { userId, isSuperAdmin: false, aal: 'aal1', memberships: memberships.map(row => ({ restaurantId: row.restaurant_id, role: row.role, status: row.status })) }
        } else if (name === 'get_stage_one_features') response = disabledStageOneFeatures
        else if (name === 'get_order_by_action') response = { replacementOrderId: null, inventoryOperations: [] }
        else if (name === 'get_shared_order_preparation_queue' && readable(storeId)) {
          const enabled = enabledStores.has(storeId)
          response = {
            enabled,
            orders: enabled ? orders.filter(row => row.restaurant_id === storeId && row.status === 'accepted' && body.p_order_ids.includes(row.id)).map(row => ({
              orderId: row.id, prepared: Number(progress.get(row.id)?.state === 'prepared'), shortages: Number(progress.get(row.id)?.state === 'shortage'), total: 1,
            })) : [],
          }
        } else if (name === 'get_shared_order_preparation' && order?.restaurant_id === storeId && readable(storeId)) {
          if (readError) return route.fulfill({ status: 503, json: { message: 'Error de prueba' } })
          const enabled = enabledStores.has(storeId) && order.status === 'accepted'
          response = { enabled, items: enabled ? [staleOperator === userId ? initial(order.id) : progress.get(order.id)] : [] }
        } else if (name === 'set_shared_order_preparation_item' && enabledStores.has(storeId) && order?.restaurant_id === storeId && readable(storeId) && order.status === 'accepted') {
          const current = progress.get(order.id)!
          expect(body.p_order_item_id).toBe(current.orderItemId)
          writes.push({ actor: userId, name, body })
          if (body.p_expected_revision === current.revision) {
            const next = { ...current, state: body.p_state, revision: current.revision + 1, updatedAt: date, updatedBy: userId }
            progress.set(order.id, next)
            response = { outcome: 'saved', item: next }
          } else {
            staleOperator = null
            response = { outcome: 'conflict', item: current }
          }
        } else if (name === 'claim_order' && body.p_action_id === tracked.action_id && tracked.status === 'generated') {
          writes.push({ actor: userId, name, body })
          Object.assign(tracked, { status: 'accepted', accepted_by: userId, accepted_at: date })
          response = { claimed: true, alreadyClaimed: false, status: 'accepted' }
        } else if (name === 'complete_order' && order?.status === 'accepted' && readable(order.restaurant_id)) {
          writes.push({ actor: userId, name, body })
          Object.assign(order, { status: 'completed', completed_at: date, inventory_outcome: order.inventory_tracked ? 'delivered' : 'none' })
          response = { alreadyDelivered: false }
        }
      } else if (request.method() === 'GET') {
        const storeId = url.searchParams.get('restaurant_id')?.replace(/^eq\./, '') ?? ''
        if (endpoint === '/auth/v1/user') response = user
        else if (endpoint === '/rest/v1/profiles') response = { id: userId, full_name: 'Operador de prueba', email: user.email, active: true }
        else if (endpoint === '/rest/v1/restaurant_members') response = memberships
        else if (endpoint === '/rest/v1/restaurants') response = memberships.find(row => `eq.${row.restaurant_id}` === url.searchParams.get('id'))?.restaurants
        else if (endpoint === '/rest/v1/orders' && readable(storeId)) {
          const visible = orders.filter(order => order.restaurant_id === storeId)
          const requested = url.searchParams.get('id')
          if (requested && !visible.some(order => `eq.${order.id}` === requested)) return route.fulfill({ status: 406, json: { message: 'Pedido fuera del comercio seleccionado' } })
          response = requested ? visible.find(order => `eq.${order.id}` === requested) : visible
        } else if (endpoint === '/rest/v1/order_items' && readable(storeId)) {
          const order = orders.find(candidate => `eq.${candidate.id}` === url.searchParams.get('order_id') && candidate.restaurant_id === storeId)!
          response = [{
            options: [], id: initial(order.id).orderItemId, order_id: order.id, product_id: id(4), product_name_snapshot: 'Caja de guantes',
            product_code_snapshot: 'GUANTE-M', quantity: 3, unit_price_cents: 170000, base_subtotal_cents: 170000,
            pricing_mode_snapshot: 'unit', options_total_unit_cents: 0, line_total_cents: 170000, notes: 'Caja cerrada',
            variant_attributes_snapshot: { Talle: 'M' }, pricing_breakdown_snapshot: { mode: 'unit', unitPriceCents: 170000, baseSubtotalCents: 170000, components: [] },
          }]
        } else if (readable(storeId) && ['/rest/v1/order_events', '/rest/v1/order_item_options'].includes(endpoint)) response = []
      }
      if (response === undefined) {
        unexpected.push(`${request.method()} ${endpoint}`)
        if (productionSmoke) return route.abort()
        return route.fulfill({ status: 403, json: { message: 'Solicitud fuera de la prueba' } })
      }
      return route.fulfill({
        json: response,
        headers: { 'Content-Range': '0-0/1', 'Access-Control-Expose-Headers': 'Content-Range' },
      })
    })
  }
  return { signIn, tracked, untracked, writes, unexpected, enable: (storeId: string) => { enabledStores.add(storeId) }, freezeReadsFor: (actor: string) => { staleOperator = actor }, failRead: () => { readError = true } }
}

test.describe('shared order preparation in the commerce panel', () => {
  test.skip(!productionSmoke && (Boolean(process.env.E2E_BASE_URL) || process.env.E2E_LIVE === '1'), 'Requires a fixture-backed app.')

  test('takes, prepares and resolves a conflict across two operators before confirming delivery', async ({ browser, baseURL }) => {
    const scenario = fixture()
    const first = await browser.newContext({ baseURL, serviceWorkers: 'block', viewport: { width: 1320, height: 860 } })
    const second = await browser.newContext({ baseURL, serviceWorkers: 'block', viewport: { width: 375, height: 800 } })
    try {
      const a = await first.newPage()
      const b = await second.newPage()
      await Promise.all([scenario.signIn(a, firstOperator), scenario.signIn(b, secondOperator)])
      await a.goto('/admin/pedidos')
      const orders = a.getByRole('table')
      await orders.getByRole('button', { name: 'Aceptar y reservar' }).click()
      await expect(orders.getByText('0 de 1 líneas preparadas')).toBeVisible()
      await orders.getByRole('link', { name: 'Preparar PED-20' }).click()
      await expect(a.getByRole('button', { name: 'Preparar pedido' })).toHaveAttribute('aria-expanded', 'true')
      const preparation = a.locator('#preparacion')
      await expect(preparation.getByText('Talle: M')).toBeVisible()
      await expect(preparation.getByText('Nota: Caja cerrada')).toBeVisible()

      scenario.freezeReadsFor(secondOperator)
      await b.goto(`/admin/pedidos/${scenario.tracked.id}#preparacion`)
      const bShortage = b.getByRole('button', { name: 'Faltante', exact: true })
      await expect(bShortage).toBeEnabled()
      await a.getByRole('button', { name: 'Preparado', exact: true }).click()
      await expect(preparation.getByRole('status')).toContainText('1 de 1 líneas preparadas')
      await expect(preparation.getByText(/Usuario …00000010/)).toBeVisible()

      await bShortage.click()
      await expect(b.getByRole('alert')).toContainText('Otro operador actualizó esta línea')
      await expect(b.getByRole('button', { name: 'Preparado', exact: true })).toHaveAttribute('aria-pressed', 'true')
      expect(scenario.writes.at(-1)).toMatchObject({ actor: secondOperator, body: { p_expected_revision: 0, p_state: 'shortage' } })
      await bShortage.click()
      await expect(bShortage).toHaveAttribute('aria-pressed', 'true')
      await expect(b.getByRole('link', { name: 'Ir a Cliente y entrega' })).toBeVisible()
      expect(scenario.writes.at(-1)).toMatchObject({ actor: secondOperator, body: { p_expected_revision: 1, p_state: 'shortage' } })
      expect(await b.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

      await a.getByRole('button', { name: 'Actualizar lista' }).click()
      await expect(preparation.getByRole('status')).toContainText('1 con faltantes')
      await a.getByRole('link', { name: 'Volver', exact: true }).click()
      await expect(a.getByRole('table').getByText('1 faltante · Revisar')).toBeVisible()
      await a.getByRole('table').getByRole('link', { name: 'Preparar PED-20' }).click()
      const confirm = a.getByRole('button', { name: 'Confirmar retiro' })
      await expect(confirm).toBeDisabled()
      expect(scenario.writes.map(write => write.name)).toEqual(['claim_order', ...Array(3).fill('set_shared_order_preparation_item')])
      await a.getByRole('checkbox', { name: /retiró todo el pedido/ }).check()
      await confirm.click()
      await expect(a.getByText('Entregado', { exact: true })).toBeVisible()
      expect(scenario.writes.at(-1)).toMatchObject({ name: 'complete_order', body: { p_order_id: scenario.tracked.id } })
      expect(scenario.unexpected).toEqual([])
    } finally {
      await Promise.all([first.close(), second.close()])
    }
  })

  test('keeps local marks separate when sharing is enabled in a second commerce without stock control', async ({ page }) => {
    const scenario = fixture()
    await scenario.signIn(page, secondOperator)
    await page.setViewportSize({ width: 1320, height: 860 })
    await page.goto('/admin/pedidos')
    await page.getByLabel('Tu comercio').selectOption(secondStore.id)
    const orders = page.getByRole('table')
    await expect(orders.getByRole('link', { name: 'Preparar PED-21' })).toBeVisible()
    await expect(orders.getByText('PED-20')).toHaveCount(0)
    await orders.getByRole('link', { name: 'Preparar PED-21' }).click()
    await expect(page.getByText(/Las marcas quedan en esta pestaña/)).toBeVisible()
    await page.getByRole('button', { name: 'Preparado', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Preparado', exact: true })).toHaveAttribute('aria-pressed', 'true')
    expect(scenario.writes).toEqual([])
    await page.reload()
    await expect(page.getByRole('button', { name: 'Preparado', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByText('Unidades reservadas.', { exact: false })).toHaveCount(0)
    scenario.enable(secondStore.id)
    await page.reload()
    await expect(page.getByText('Las marcas se comparten con los operadores del comercio.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Preparado', exact: true })).toHaveAttribute('aria-pressed', 'false')
    expect(scenario.writes).toEqual([])
    await page.getByRole('button', { name: 'Preparado', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Preparado', exact: true })).toHaveAttribute('aria-pressed', 'true')
    expect(scenario.writes).toEqual([expect.objectContaining({
      name: 'set_shared_order_preparation_item',
      body: expect.objectContaining({ p_restaurant_id: secondStore.id, p_order_id: scenario.untracked.id, p_expected_revision: 0 }),
    })])
    expect(scenario.unexpected).toEqual([])
  })

  test('requires explicit local fallback when shared preparation is unavailable', async ({ page }) => {
    const scenario = fixture()
    scenario.tracked.status = 'accepted'
    scenario.failRead()
    await scenario.signIn(page, firstOperator)
    await page.goto(`/admin/pedidos/${scenario.tracked.id}#preparacion`)
    await expect(page.getByRole('alert')).toHaveText('No se pudo cargar la preparación compartida.')
    await expect(page.getByRole('button', { name: 'Faltante', exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: 'Usar lista de esta pestaña' }).click()
    await page.getByRole('button', { name: 'Faltante', exact: true }).click()
    await expect(page.getByText(/Las marcas quedan en esta pestaña/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Faltante', exact: true })).toHaveAttribute('aria-pressed', 'true')
    expect(scenario.writes).toEqual([])
    expect(scenario.unexpected).toEqual([])
  })
})
