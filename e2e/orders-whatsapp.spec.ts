import { expect, test, type Page } from '@playwright/test'
import { disabledStageOneFeatures } from './stage-one-fixture'

const restaurantId = '21000000-0000-4000-8000-000000000001'
const userId = '22000000-0000-4000-8000-000000000001'
const restaurant = {
  id: restaurantId, name: 'Casa Móvil', trade_name: 'Casa Móvil', slug: 'casa-movil', description: '', status: 'active',
  whatsapp_phone_e164: '+5493492123456', address: 'San Martín 123', city: 'Rafaela', timezone: 'America/Argentina/Cordoba', currency_code: 'ARS', locale: 'es-AR',
  logo_path: null, cover_path: null, primary_color: '#4338ca', secondary_color: '#e0e7ff', delivery_enabled: true, pickup_enabled: true,
  minimum_order_cents: 0, default_preparation_minutes: 30, public_menu_enabled: true, store_enabled: true, updated_at: new Date().toISOString(),
}
const paidOrder = {
  id: '23000000-0000-4000-8000-000000000001', restaurant_id: restaurantId, action_id: '24000000-0000-4000-8000-000000000001',
  display_number: 'CM-0001', status: 'generated', channel: 'store', checkout_mode: 'online', payment_status: 'approved', inventory_tracked: true, inventory_outcome: 'none',
  customer_name: 'Lucía Fernández', customer_phone: '+54 9 3492 123456', fulfillment_type: 'pickup',
  delivery_address: null, delivery_city: null, delivery_neighborhood: null, delivery_floor: null, delivery_apartment: null, delivery_reference: null, customer_notes: null,
  payment_method_id: '25000000-0000-4000-8000-000000000001', payment_method_name_snapshot: 'Mercado Pago', payment_transfer_alias_snapshot: null,
  payment_account_holder_snapshot: null, payment_bank_name_snapshot: null, payment_instructions_snapshot: null,
  subtotal_cents: 1050000, discount_cents: 0, surcharge_cents: 0, delivery_fee_cents: 0, total_cents: 1050000, currency_code: 'ARS',
  whatsapp_opened_at: null, accepted_by: null, accepted_at: null, completed_at: null, cancelled_at: null, cancel_reason: null,
  created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
}
const orders = [paidOrder,
  { ...paidOrder, id: '23000000-0000-4000-8000-000000000002', display_number: 'CM-0002', payment_status: 'pending', customer_name: 'Tomás Rodríguez' },
  { ...paidOrder, id: '23000000-0000-4000-8000-000000000003', display_number: 'CM-0003', customer_name: 'Cliente sin teléfono válido', customer_phone: 'sin teléfono' },
]
const inventoryHistoryEntry = {
  id: '2a000000-0000-4000-8000-000000000001', kind: 'external_sale', orderId: paidOrder.id, sourceOperationId: null,
  reason: 'Venta de prueba del mostrador', externalReference: 'Comprobante 123', actorUserId: userId,
  actorName: 'Administración Casa Móvil', createdAt: paidOrder.created_at, result: {},
  movements: [{ productId: '28000000-0000-4000-8000-000000000001', deltaOnHand: '-1', deltaReserved: '0', returnedQuantity: '0', onHandAfter: '9', reservedAfter: '2' }],
}

async function adminFixture(page: Page, options: { inventoryCounting?: boolean; inventoryHistory?: boolean; inventoryMode?: 'never_enabled' | 'enforced'; whatsappOrders?: boolean; claims?: string[] } = {}) {
  const currentOrders = orders.map((order, index) => ({ ...order,
    action_id: `24000000-0000-4000-8000-00000000000${index + 1}`,
    accepted_by: null as string | null, accepted_at: null as string | null,
    ...(options.whatsappOrders ? { checkout_mode: 'whatsapp', payment_status: 'unpaid', payment_method_name_snapshot: 'Efectivo' } : {}),
  }))
  const user = { id: userId, aud: 'authenticated', role: 'authenticated', email: 'admin@example.invalid', app_metadata: {}, user_metadata: {}, factors: [], created_at: new Date().toISOString() }
  // Synthetic local session. All provider requests below are intercepted; no credentials or remote service are used.
  const expiresAt = Math.floor(Date.now() / 1000) + 3600
  const accessToken = [
    Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'),
    Buffer.from(JSON.stringify({ sub: userId, aud: 'authenticated', role: 'authenticated', aal: 'aal1', exp: expiresAt })).toString('base64url'),
    Buffer.from('synthetic-e2e-signature').toString('base64url'),
  ].join('.')
  await page.addInitScript(({ session, selected }) => {
    localStorage.setItem('sb-e2e-auth-token', JSON.stringify(session))
    localStorage.setItem('mozzi:selected-restaurant', selected)
  }, { session: { access_token: accessToken, refresh_token: 'synthetic-e2e-refresh', expires_in: 3600, expires_at: expiresAt, token_type: 'bearer', user }, selected: restaurantId })
  await page.routeWebSocket('wss://e2e.invalid/**', socket => socket.close())
  const unexpected: string[] = []
  await page.route('https://e2e.invalid/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    let body: unknown
    if (request.method() === 'GET' && path === '/auth/v1/user') body = user
    else if (request.method() === 'GET' && path === '/rest/v1/profiles') body = { id: userId, full_name: 'Administración Casa Móvil', email: user.email, active: true }
    else if (request.method() === 'GET' && path === '/rest/v1/restaurant_members') body = [{ id: '26000000-0000-4000-8000-000000000001', restaurant_id: restaurantId, role: 'restaurant_admin', status: 'active', restaurants: restaurant }]
    else if (request.method() === 'POST' && path === '/rest/v1/rpc/get_actor_authorization') body = { userId, isSuperAdmin: false, aal: 'aal1', memberships: [{ restaurantId, role: 'restaurant_admin', status: 'active' }] }
    else if (request.method() === 'POST' && path === '/rest/v1/rpc/get_stage_one_features') body = disabledStageOneFeatures
    else if (request.method() === 'POST' && path === '/rest/v1/rpc/get_shared_order_preparation') body = { enabled: false, items: [] }
    else if (request.method() === 'POST' && path === '/rest/v1/rpc/get_shared_order_preparation_queue') body = { enabled: false, orders: [] }
    else if (request.method() === 'GET' && path === '/rest/v1/restaurants') body = restaurant
    else if (request.method() === 'GET' && path === '/rest/v1/orders') {
      const id = new URL(request.url()).searchParams.get('id')?.replace(/^eq\./, '')
      body = id ? currentOrders.find(order => order.id === id) : currentOrders
    }
    else if (request.method() === 'GET' && path === '/rest/v1/order_items') body = [{
      options: [], id: '27000000-0000-4000-8000-000000000001', order_id: paidOrder.id, product_name_snapshot: 'Funda de silicona', product_code_snapshot: 'FUN-NEGRO', quantity: 1,
      unit_price_cents: 1050000, base_subtotal_cents: 1050000, pricing_mode_snapshot: 'unit', options_total_unit_cents: 0, line_total_cents: 1050000, notes: null,
      pricing_breakdown_snapshot: { mode: 'unit', unitPriceCents: 1050000, baseSubtotalCents: 1050000, components: [] }, variant_attributes_snapshot: { Modelo: 'iPhone 15', Color: 'Negro' },
    }]
    else if (request.method() === 'GET' && ['/rest/v1/order_events', '/rest/v1/order_item_options'].includes(path)) body = []
    else if (request.method() === 'GET' && path === '/rest/v1/sellers') body = []
    else if (request.method() === 'POST' && path === '/rest/v1/rpc/get_order_by_action') {
      const order = currentOrders.find(order => order.action_id === request.postDataJSON().p_action_id)!
      body = {
        replacementOrderId: null, inventoryOperations: [], id: order.id, restaurantId, actionId: order.action_id,
        displayNumber: order.display_number, status: order.status, channel: order.channel, checkoutMode: order.checkout_mode,
        paymentStatus: order.payment_status, inventoryTracked: order.inventory_tracked, inventoryOutcome: order.inventory_outcome,
        customerName: order.customer_name, customerPhone: order.customer_phone, fulfillmentType: order.fulfillment_type,
        deliveryAddress: null, deliveryCity: null, deliveryNeighborhood: null, deliveryFloor: null, deliveryApartment: null,
        deliveryReference: null, customerNotes: null, paymentMethodName: order.payment_method_name_snapshot,
        paymentInstructions: null, transferAlias: null, subtotalCents: order.subtotal_cents, discountCents: 0,
        surchargeCents: 0, deliveryFeeCents: 0, totalCents: order.total_cents, currencyCode: order.currency_code,
        whatsappOpenedAt: null, acceptedBy: order.accepted_by, acceptedByName: order.accepted_by ? 'Administración Casa Móvil' : null,
        acceptedAt: order.accepted_at, completedBy: null, completedByName: null, completedAt: null, cancelledBy: null,
        cancelledByName: null, cancelledAt: null, cancelReason: null, expiresAt: null, createdAt: order.created_at,
        updatedAt: order.updated_at, items: [], events: [],
      }
    }
    else if (request.method() === 'POST' && path === '/rest/v1/rpc/claim_order') {
      const actionId = request.postDataJSON().p_action_id
      options.claims?.push(actionId)
      const order = currentOrders.find(order => order.action_id === actionId)!
      const claimed = ['generated', 'whatsapp_opened'].includes(order.status)
      if (claimed) { order.status = 'accepted'; order.accepted_by = userId; order.accepted_at = new Date().toISOString() }
      body = { claimed, alreadyClaimed: !claimed, status: order.status }
    }
    else if (request.method() === 'POST' && path === '/rest/v1/rpc/get_inventory_overview') body = {
      policy: { mode: options.inventoryCounting ? 'paused' : (options.inventoryMode ?? 'enforced'), version: '1', activatedAt: options.inventoryMode === 'never_enabled' ? null : '2026-10-27T12:00:00Z', pausedAt: null, cutoverId: options.inventoryCounting ? '29000000-0000-4000-8000-000000000001' : null, countStartedAt: options.inventoryCounting ? '2026-10-27T12:00:00Z' : null, businessConfirmed: true, businessPolicy: { otherChannels: 'record_before_handoff' } },
      operations: options.inventoryHistory ? [inventoryHistoryEntry] : [],
    }
    else if (request.method() === 'GET' && path === '/rest/v1/inventory_operations' && options.inventoryHistory) body = [
      { id: inventoryHistoryEntry.id, external_reference: inventoryHistoryEntry.externalReference },
    ]
    else if (request.method() === 'POST' && path === '/rest/v1/rpc/get_inventory_items') body = {
      items: ['Funda negra', 'Funda roja', 'Cable USB'].map((name, index) => ({ productId: '28000000-0000-4000-8000-00000000000' + (index + 1), name, code: 'PROD-00' + index, archived: false, initialized: true, onHand: '10', reserved: '2', available: '8', version: '1' })), nextCursor: null,
    }
    else {
      unexpected.push(`${request.method()} ${path}`)
      await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ message: 'Unexpected mocked request' }) })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Content-Range': path === '/rest/v1/order_items' ? '0-0/1' : '0-2/3', 'Access-Control-Expose-Headers': 'Content-Range' }, body: JSON.stringify(body) })
  })
  return unexpected
}

test.describe('admin WhatsApp contact', () => {
  test.skip(Boolean(process.env.E2E_BASE_URL) || process.env.E2E_LIVE === '1', 'This suite uses only the isolated e2e.invalid mock environment.')

  test('mobile preparation is printable without the rest of the order detail', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 })
    const claims: string[] = []
    const unexpected = await adminFixture(page, { claims })
    await page.goto(`/admin/pedidos/${paidOrder.id}`)
    await page.getByRole('button', { name: 'Aceptar para preparar' }).click()
    await page.getByRole('button', { name: 'Preparar pedido' }).click()
    await page.getByRole('button', { name: 'Faltante' }).click()
    await expect(page.getByText('0 de 1 líneas preparadas · 1 con faltantes')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.emulateMedia({ media: 'print' })
    const print = page.locator('.order-prep-print')
    await expect(print).toBeVisible()
    await expect(print).toContainText('Preparación del pedido CM-0001')
    await expect(print).toContainText('Modelo: iPhone 15')
    await expect(print).toContainText('Faltante')
    await expect(page.getByText('Lucía Fernández', { exact: true })).toBeHidden()
    expect(claims).toEqual([paidOrder.action_id])
    expect(unexpected).toEqual([])
  })

  test('order filters survive list, detail and return while a change resets pagination', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const unexpected = await adminFixture(page)
    const listPath = '/admin/pedidos?q=Luc%C3%ADa&status=generated&fulfillment=pickup&from=2026-10-01&to=2026-10-31&page=2'
    await page.goto(listPath)
    await expect(page.getByLabel('Buscar')).toHaveValue('Lucía')
    const status = page.getByRole('combobox', { name: 'Estado', exact: true })
    await expect(status).toHaveValue('generated')
    await expect(page.getByLabel('Modalidad')).toHaveValue('pickup')
    await page.getByRole('link', { name: 'Ver CM-0001' }).click()
    await expect(page.getByRole('heading', { name: 'CM-0001', exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Volver' })).toHaveAttribute('href', listPath)
    await page.getByRole('link', { name: 'Volver' }).click()
    await expect(page).toHaveURL(new RegExp(`${listPath.replace(/[?]/g, '\\?')}$`))
    await expect(status).toHaveValue('generated')
    await status.selectOption('completed')
    await expect(page).not.toHaveURL(/(?:\?|&)page=/)
    await expect(page).toHaveURL(/status=completed/)
    expect(unexpected).toEqual([])
  })

  test('desktop keeps the stock table usable while activation guidance is visible', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const unexpected = await adminFixture(page, { inventoryMode: 'never_enabled' })
    await page.goto('/admin/stock')
    await expect(page.getByRole('heading', { name: 'Activar control de stock' })).toBeVisible()
    const balances = page.locator('.admin-inventory-balances')
    await balances.scrollIntoViewIfNeeded()
    await expect(page.getByRole('table', { name: 'Existencias de productos' })).toBeVisible()
    await expect(page.getByText('Funda negra', { exact: true })).toBeInViewport()
    await expect(page.getByRole('link', { name: 'Editar stock de Cable USB' })).toBeInViewport()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.screenshot({ path: testInfo.outputPath('stock-activation-desktop.png'), fullPage: true })
    expect(unexpected).toEqual([])
  })

  for (const viewport of [
    { width: 360, height: 640 },
    { width: 768, height: 740 },
    { width: 1366, height: 700 },
  ]) {
    test('Pedidos y Stock conservan sus controles a ' + viewport.width + ' px', async ({ page }, testInfo) => {
      test.setTimeout(60_000)
      const loaded = { timeout: 12_000 }
      await page.setViewportSize(viewport)
      const unexpected = await adminFixture(page, { inventoryHistory: true })
      await page.goto('/admin/pedidos')
      await expect(page.getByRole('link', { name: 'Ver CM-0001' })).toBeVisible(loaded)
      const customDates = page.locator('summary').filter({ hasText: 'Fechas personalizadas' })
      await customDates.focus()
      await page.keyboard.press('Enter')
      await expect(page.getByLabel('Desde')).toBeVisible()
      await expect(page.getByLabel('Hasta')).toBeVisible()
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width)
      await page.screenshot({ path: testInfo.outputPath('pedidos-' + viewport.width + '.png'), fullPage: true })

      await page.goto('/admin/pedidos/tomar/' + paidOrder.action_id)
      await expect(page.getByRole('heading', { name: 'Cliente y entrega' })).toBeVisible(loaded)
      await expect(page.getByRole('button', { name: 'Aceptar para preparar' })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Abrir detalle completo' })).toHaveAttribute('href', '/admin/pedidos/' + paidOrder.id)
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width)
      await page.screenshot({ path: testInfo.outputPath('pedido-whatsapp-' + viewport.width + '.png'), fullPage: true })

      await page.goto('/admin/stock')
      await expect(page.getByRole('table', { name: 'Existencias de productos' })).toBeVisible(loaded)
      await page.getByText('Historial de movimientos', { exact: true }).click()
      const recentMovements = page.getByRole('table', { name: 'Último movimiento' })
      await expect(recentMovements.getByText('Comprobante 123')).toBeVisible()
      await recentMovements.getByText('Ver cantidades', { exact: true }).click()
      await expect(recentMovements.getByText('Funda negra: existencia -1, reserva 0. Saldo: 9.')).toBeVisible()
      await expect(recentMovements.getByRole('link', { name: 'Ver pedido' })).toHaveAttribute('href', '/admin/pedidos/' + paidOrder.id)
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width)
      await page.screenshot({ path: testInfo.outputPath('historial-stock-' + viewport.width + '.png'), fullPage: true })
      expect(unexpected).toEqual([])
    })
  }

  for (const viewport of [{ name: 'desktop', width: 1440, height: 900 }, { name: 'mobile', width: 390, height: 844 }]) {
    test(`${viewport.name} accepts from the list, detail and WhatsApp entry point with one shared action`, async ({ page }) => {
      await page.setViewportSize(viewport)
      const claims: string[] = []
      const unexpected = await adminFixture(page, { whatsappOrders: true, claims })
      for (const [index, entry] of ['list', 'detail', 'link'].entries()) {
        const orderId = `23000000-0000-4000-8000-00000000000${index + 1}`
        const actionId = `24000000-0000-4000-8000-00000000000${index + 1}`
        await page.goto(entry === 'list' ? '/admin/pedidos' : entry === 'detail' ? `/admin/pedidos/${orderId}` : `/admin/pedidos/tomar/${actionId}`)
        const acceptance = entry === 'list'
          ? (viewport.name === 'desktop' ? page.getByRole('row').filter({ hasText: 'CM-0001' }) : page.getByRole('article').first()).getByRole('button', { name: 'Aceptar y reservar' })
          : page.getByRole('button', { name: 'Aceptar y reservar' })
        await acceptance.click()
        await expect(acceptance).toHaveCount(0)
        expect(claims).toHaveLength(index + 1)
        expect(claims[index]).toBe(actionId)
        await page.goto(`/admin/pedidos/tomar/${actionId}`)
        await expect(page.getByRole('heading', { name: 'Aceptado', exact: true })).toBeVisible()
        await expect(page.getByRole('button', { name: /Aceptar/ })).toHaveCount(0)
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      }
      expect(unexpected).toEqual([])
    })

    test(`${viewport.name} shows safe contact actions and an unambiguous paid state`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      const unexpected = await adminFixture(page)
      await page.goto('/admin/pedidos')
      await expect(page.getByRole('heading', { name: 'Pedidos', exact: true })).toBeVisible()
      await expect(page.getByText('3 resultados', { exact: true })).toBeVisible()
      const container = viewport.name === 'desktop' ? page.getByRole('table') : page.locator('article').first()
      await expect(container).toBeVisible()
      const approved = container.getByRole('link', { name: 'Escribir a Lucía Fernández por WhatsApp sobre CM-0001' })
      await expect(approved).toBeVisible()
      await expect(approved).toHaveAttribute('target', '_blank')
      await expect(approved).toHaveAttribute('rel', 'noopener noreferrer')
      await expect(approved).toHaveAttribute('title', 'Escribir a Lucía Fernández por WhatsApp sobre CM-0001')
      const destination = new URL((await approved.getAttribute('href'))!)
      expect(destination.origin).toBe('https://wa.me')
      expect(destination.pathname).toBe('/5493492123456')
      expect(destination.searchParams.get('text')).toBe('Hola, Lucía Fernández. Somos Casa Móvil. Recibimos tu pedido CM-0001 y lo estamos preparando. ¡Gracias por tu compra!')
      const box = await approved.boundingBox()
      expect(box!.width).toBeGreaterThanOrEqual(44)
      expect(box!.height).toBeGreaterThanOrEqual(44)
      const approvedRow = viewport.name === 'desktop' ? page.getByRole('row').filter({ hasText: 'CM-0001' }) : container
      await expect(approvedRow.getByText('Pagado · Pendiente de preparación')).toBeVisible()
      await expect(approvedRow.getByText('Generado', { exact: true })).toHaveCount(0)
      const pendingRow = viewport.name === 'desktop' ? page.getByRole('row').filter({ hasText: 'CM-0002' }) : page.locator('article').nth(1)
      const pending = pendingRow.getByRole('link', { name: /por WhatsApp/ })
      const pendingMessage = new URL((await pending.getAttribute('href'))!).searchParams.get('text')!
      expect(pendingMessage).toContain('Te escribimos por tu pedido CM-0002.')
      expect(pendingMessage).not.toContain('preparando')
      const invalidRow = viewport.name === 'desktop' ? page.getByRole('row').filter({ hasText: 'CM-0003' }) : page.locator('article').nth(2)
      await expect(invalidRow.getByRole('link', { name: /por WhatsApp/ })).toHaveCount(0)
      await expect(invalidRow.getByRole('link', { name: 'Ver CM-0003' })).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      if (viewport.name === 'desktop') expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1)).toBe(true)
      if (viewport.name === 'mobile') {
        await page.getByText('Fechas personalizadas', { exact: true }).click()
        const from = await page.getByLabel('Desde', { exact: true }).boundingBox()
        const to = await page.getByLabel('Hasta', { exact: true }).boundingBox()
        expect(from!.y).toBe(to!.y)
        await page.getByText('Fechas personalizadas', { exact: true }).click()
        const number = await approvedRow.getByText('CM-0001', { exact: true }).boundingBox()
        const state = await approvedRow.getByText('Pagado · Pendiente de preparación').boundingBox()
        expect(state!.y).toBeGreaterThanOrEqual(number!.y + number!.height)
      }
      // The final send remains with the operator. Do not follow or open any WhatsApp link during this test.
      await page.screenshot({ path: testInfo.outputPath(`orders-whatsapp-${viewport.name}.png`), fullPage: true })
      expect(unexpected).toEqual([])
    })

    test(`${viewport.name} keeps stock editing prominent and occasional inventory tools collapsed`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      const unexpected = await adminFixture(page)
      await page.goto('/admin/stock')
      await expect(page.getByRole('heading', { name: 'Stock', exact: true })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Editar stock de Funda negra' })).toHaveAttribute('href', '/admin/catalogo/productos/28000000-0000-4000-8000-000000000001')
      const balances = page.getByRole('table', { name: 'Existencias de productos' })
      const firstProduct = balances.getByRole('row').filter({ hasText: 'Funda negra' })
      const editStock = await firstProduct.getByRole('link', { name: 'Editar stock de Funda negra' }).boundingBox()
      expect(editStock!.x).toBeGreaterThanOrEqual(0)
      expect(editStock!.x + editStock!.width).toBeLessThanOrEqual(viewport.width)
      if (viewport.name === 'mobile') {
        for (const label of ['Total', 'Reservado', 'Disponible']) await expect(firstProduct.getByText(label, { exact: true })).toBeVisible()
        const quantities = await firstProduct.locator('.inventory-quantity').evaluateAll(cells => cells.map(cell => cell.getBoundingClientRect().top))
        expect(new Set(quantities).size).toBe(1)
        expect(editStock!.height).toBeGreaterThanOrEqual(44)
      }
      await expect(page.getByRole('combobox', { name: 'Acción', exact: true })).not.toBeVisible()
      if (viewport.name === 'desktop') {
        await expect(balances).toBeInViewport({ ratio: 1 })
        await expect(page.getByRole('button', { name: 'Nuevo movimiento' })).toBeInViewport({ ratio: 1 })
      }
      await page.getByText('Ingresos, ajustes y ventas externas', { exact: true }).click()
      await expect(page.getByRole('combobox', { name: 'Acción', exact: true })).toBeVisible()
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      await page.getByText('Ingresos, ajustes y ventas externas', { exact: true }).click()
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      await page.evaluate(() => window.scrollTo(0, 0))
      await page.screenshot({ path: testInfo.outputPath(`stock-overview-${viewport.name}.png`), fullPage: true })
      expect(unexpected).toEqual([])
    })

    test(`${viewport.name} prioritizes the paid order and customer over its technical history`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      const unexpected = await adminFixture(page)
      await page.goto('/admin/pedidos/' + paidOrder.id)
      await expect(page.getByRole('heading', { name: 'CM-0001', exact: true })).toBeVisible()
      await expect(page.getByText('Pagado · Pendiente de preparación', { exact: true })).toHaveCount(1)
      await expect(page.getByRole('button', { name: 'Aceptar para preparar' })).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Cliente y entrega' })).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      await page.screenshot({ path: testInfo.outputPath(`order-detail-${viewport.name}.png`), fullPage: true })
      expect(unexpected).toEqual([])
    })
  }

  test('mobile keeps stock count inputs visible within each product row', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const unexpected = await adminFixture(page, { inventoryCounting: true })
    await page.goto('/admin/stock')
    const balances = page.getByRole('table', { name: 'Existencias de productos' })
    await expect(balances).toBeVisible()
    const count = balances.getByRole('textbox', { name: 'Conteo de Funda negra', exact: true })
    await expect(count).toBeVisible()
    const box = await count.boundingBox()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(390)
    expect(box!.height).toBeGreaterThanOrEqual(44)
    await count.fill('10')
    await expect(count).toHaveValue('10')
    await expect(balances.getByRole('link', { name: /Editar stock/ })).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.screenshot({ path: testInfo.outputPath('stock-count-mobile.png'), fullPage: true })
    expect(unexpected).toEqual([])
  })
})
