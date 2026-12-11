import { expect, type Page } from '@playwright/test'
import { disabledStageOneFeatures } from './stage-one-fixture'

export const reportsAppOrigin = 'https://www.mozzi-comercio.online'
export const reportsProductionSmoke = process.env.E2E_REPORTS_PRODUCTION === '1'
export const reportsBackend = reportsProductionSmoke ? 'https://supabase.mozzi-comercio.online' : 'https://e2e.invalid'

const id = (n: number) => `47000000-0000-4000-8000-${String(n).padStart(12, '0')}`
export const firstCommerce = id(1)
export const secondCommerce = id(2)
const userId = id(3)
// December 7 in the commerce's time zone, December 8 in the browser.
const now = '2026-12-08T01:30:00Z'
const today = '2026-12-07'
const timezone = 'America/Argentina/Cordoba'
const restaurant = {
  id: firstCommerce, name: 'Mayorista El Trébol', trade_name: 'Mayorista El Trébol', slug: 'mayorista-el-trebol',
  description: '', status: 'active', timezone, currency_code: 'ARS', locale: 'es-AR',
  whatsapp_phone_e164: '', address: '', city: 'Esperanza', logo_path: null, cover_path: null,
  primary_color: '#085940', secondary_color: '#b3d6c2', delivery_enabled: true, pickup_enabled: true,
  minimum_order_cents: 0, default_preparation_minutes: 30, public_menu_enabled: true, store_enabled: true,
  inventory_mode: 'enforced', updated_at: now,
}
const other = { ...restaurant, id: secondCommerce, name: 'Despensa del Molino', trade_name: 'Despensa del Molino', slug: 'despensa-del-molino', inventory_mode: 'never_enabled' }
const restaurants = [restaurant, other]

function shiftDate(date: string, days: number) {
  const value = new Date(date + 'T12:00:00Z')
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

const amounts = [120_000, 145_000, 140_000, 206_000, 160_000, 227_000, 194_500, 156_000, 208_500, 184_000, 267_500, 221_000, 312_000, 264_000]
const quantities = [2, 3, 3, 4, 4, 5, 4, 3, 4, 3, 5, 4, 6, 5]
const products = [
  { name: 'Yerba mate', sku: 'YER-500', variant: { Presentación: '500 g' }, units: 240 },
  { name: 'Arroz largo fino', sku: 'ARR-1000', variant: { Presentación: '1 kg' }, units: 192 },
  { name: 'Aceite de girasol', sku: 'ACE-1500', variant: { Presentación: '1,5 l' }, units: 144 },
  { name: 'Harina de trigo 000', sku: 'HAR-1000', variant: { Presentación: '1 kg' }, units: 108 },
  { name: 'Fideos tirabuzón', sku: 'FID-500', variant: { Presentación: '500 g' }, units: 72 },
]

interface ReportArgs { p_restaurant_id: string; p_from: string; p_to: string }
type Group = 'today' | 'upcoming' | 'undated'
interface AttentionArgs { p_restaurant_id: string; p_group: Group; p_offset: number }

function report({ p_restaurant_id: commerce, p_from: from, p_to: to }: ReportArgs) {
  const duration = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1
  const multiplier = commerce === secondCommerce ? 0.5 : 1
  const days = (start: string) => Array.from({ length: duration }, (_, index) => {
    const date = shiftDate(start, index)
    const day = Math.round((Date.parse(date) - Date.parse(shiftDate(today, -13))) / 86_400_000)
    return { from: date, to: date, currency: 'ARS', amountCents: String((amounts[day] ?? 0) * multiplier * 100), deliveries: quantities[day] ?? 0 }
  })
  const series = days(from)
  const totals = (rows: typeof series) => {
    const deliveries = rows.reduce((sum, row) => sum + row.deliveries, 0)
    const cents = rows.reduce((sum, row) => sum + Number(row.amountCents), 0)
    return { deliveries, amounts: deliveries ? [{ currency: 'ARS', amountCents: String(cents), deliveries }] : [] }
  }
  const current = totals(series)
  const previousFrom = shiftDate(from, -duration)
  const items = commerce === firstCommerce ? products : [{ name: 'Dulce de membrillo', sku: 'DUL-500', variant: {}, units: 8 }]
  return {
    from, to, previousFrom, previousTo: shiftDate(from, -1), timezone, bucket: 'day',
    current, previous: totals(days(previousFrom)), series: current.deliveries ? series : [],
    products: current.deliveries ? items.map(row => ({ ...row, units: Math.round(row.units * current.deliveries / 30) })) : [],
  }
}

const attentionRow = (n: number, customer: string, estimatedDate: string | null) => ({
  id: id(n), number: `ET-${String(n).padStart(4, '0')}`, customer, status: 'accepted', estimatedDate,
})
export const pending = attentionRow(182, 'Almacén La Esquina', '2026-12-05')
const groups: Record<Group, ReturnType<typeof attentionRow>[]> = {
  today: [pending, attentionRow(186, 'Despensa del Puente', today), attentionRow(191, 'Mercado Los Tilos', today)],
  upcoming: [attentionRow(195, 'Autoservicio La Estación', '2026-12-09')],
  undated: [attentionRow(193, 'Proveeduría del Sur', null)],
}
const detail = {
  id: pending.id, restaurant_id: firstCommerce, action_id: id(301), display_number: pending.number,
  status: pending.status, customer_name: pending.customer, customer_phone: '', fulfillment_type: 'delivery',
  estimated_delivery_date: pending.estimatedDate, delivery_address: null, delivery_city: null, delivery_neighborhood: null,
  delivery_floor: null, delivery_apartment: null, delivery_reference: null, customer_notes: null, payment_method_id: id(36),
  payment_method_name_snapshot: 'Transferencia', payment_transfer_alias_snapshot: null, payment_account_holder_snapshot: null,
  payment_bank_name_snapshot: null, payment_instructions_snapshot: null, subtotal_cents: 9300000, total_cents: 9300000,
  discount_cents: 0, surcharge_cents: 0, delivery_fee_cents: 0, currency_code: 'ARS', whatsapp_opened_at: null,
  accepted_by: userId, accepted_at: '2026-12-04T15:00:00Z', completed_at: null, cancelled_at: null,
  cancel_reason: null, created_at: '2026-12-04T14:00:00Z', updated_at: '2026-12-04T15:00:00Z',
}

export async function reportsFixture(page: Page, access: 'member' | 'anonymous' = 'member') {
  const reports: ReportArgs[] = []
  const attention: AttentionArgs[] = []
  const unexpected: string[] = []
  if (reportsProductionSmoke) {
    await page.context().route('**/*', async route => {
      const request = route.request()
      const url = new URL(request.url())
      const frontendPath = ['/admin','/admin/reportes','/login',`/admin/pedidos/${pending.id}`].includes(url.pathname)
        || ['/assets/', '/fonts/', '/brand/'].some(prefix => url.pathname.startsWith(prefix))
        || ['/favicon.png', '/icons.svg'].includes(url.pathname)
      if (url.origin === reportsAppOrigin && request.method() === 'GET' && frontendPath) {
        const response = await route.fetch({ maxRedirects: 0 })
        if (response.status() < 300 || response.status() >= 400) return route.fulfill({ response })
      }
      unexpected.push(`${request.method()} ${url.origin}${url.pathname}`)
      return route.abort()
    })
    await page.context().routeWebSocket('**/*', socket => socket.close())
  }
  const failures: string[] = []
  page.on('pageerror', error => failures.push(error.message))
  await page.clock.setFixedTime(new Date(now))
  const user = { id: userId, aud: 'authenticated', role: 'authenticated', email: 'pedidos@example.invalid', app_metadata: {}, user_metadata: {}, factors: [], created_at: now }
  const memberships = restaurants.map((store, index) => ({
    id: id(20 + index), restaurant_id: store.id, restaurants: store, role: index ? 'order_manager' : 'restaurant_admin', status: 'active',
  }))
  if (access === 'member') {
    const exp = Math.floor(Date.parse(now) / 1000) + 86400
    const token = [
      Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'),
      Buffer.from(JSON.stringify({ sub: userId, aud: 'authenticated', role: 'authenticated', aal: 'aal1', exp })).toString('base64url'),
      Buffer.from('isolated-test').toString('base64url'),
    ].join('.')
    await page.addInitScript(({ session, selected, sessionKey }) => {
      localStorage.setItem(sessionKey, JSON.stringify(session))
      localStorage.setItem('mozzi:selected-restaurant', selected)
    }, { session: { access_token: token, refresh_token: 'synthetic', expires_at: exp, expires_in: 86400, token_type: 'bearer', user }, selected: firstCommerce, sessionKey: `sb-${new URL(reportsBackend).hostname.split('.')[0]}-auth-token` })
  }
  if (!reportsProductionSmoke) await page.routeWebSocket('wss://e2e.invalid/**', socket => socket.close())
  await page.route(`${reportsBackend}/**`, async route => {
    const request = route.request()
    const url = new URL(request.url())
    const endpoint = url.pathname
    let json: unknown
    if (request.method() === 'POST' && endpoint.startsWith('/rest/v1/rpc/')) {
      const rpc = endpoint.split('/').at(-1)
      const args = request.postDataJSON()
      if (rpc === 'get_actor_authorization') {
        json = { userId, isSuperAdmin: false, aal: 'aal1', memberships: memberships.map(row => ({ restaurantId: row.restaurant_id, role: row.role, status: row.status })) }
      } else if (rpc === 'get_stage_one_features') json = disabledStageOneFeatures
      else if (rpc === 'get_order_metrics') {
        json = { generated: 0, whatsappOpened: 0, accepted: 0, completed: 0, cancelled: 0, expired: 0, acceptedAmountCents: 0, completedAmountCents: 0, byPaymentMethod: [], byFulfillment: {} }
      } else if (rpc === 'get_delivery_report') {
        expect(access).toBe('member')
        expect(restaurants.map(row => row.id)).toContain(args.p_restaurant_id)
        reports.push(args)
        json = report(args)
      } else if (rpc === 'get_store_operations_report') {
        expect(access).toBe('member')
        expect(restaurants.map(row => row.id)).toContain(args.p_restaurant_id)
        const hasData = args.p_restaurant_id === firstCommerce && report(args).current.deliveries > 0
        const empty = { eligible: 0, samples: 0, averageSeconds: null }
        json = {
          acceptance: hasData ? { eligible: 6, samples: 5, averageSeconds: 1200 } : empty,
          delivery: hasData ? { eligible: 4, samples: 3, averageSeconds: 7200 } : empty,
          collection: hasData ? [
            { currency: 'ARS', amountCents: '1234000', recorded: 1, unrecorded: 2, notApplicable: 0 },
            { currency: 'CLP', amountCents: null, recorded: 0, unrecorded: 0, notApplicable: 1 },
            { currency: 'EUR', amountCents: null, recorded: 0, unrecorded: 1, notApplicable: 0 },
            { currency: 'USD', amountCents: '0', recorded: 1, unrecorded: 0, notApplicable: 0 },
          ] : [],
        }
      } else if (rpc === 'get_store_operations_attention') {
        expect(access).toBe('member')
        expect(restaurants.map(row => row.id)).toContain(args.p_restaurant_id)
        json = args.p_restaurant_id === firstCommerce ? {
          zones: [{ id: id(304), name: 'Zona Norte', total: 3, withEstimate: 2, withoutEstimate: 1 }],
          shortages: { enabled: true, lines: 1, orders: 1, products: [{ name: 'Yerba de prueba', sku: 'YER-FALTA', variant: {}, lines: 1 }] },
        } : { zones: [], shortages: { enabled: false, lines: 0, orders: 0, products: [] } }
      } else if (rpc === 'get_shared_order_preparation_queue') {
        expect(args.p_restaurant_id).toBe(firstCommerce)
        json = { enabled: true, orders: args.p_order_ids.includes(pending.id) ? [
          { orderId: pending.id, total: 3, prepared: 1, shortages: 1 },
        ] : [] }
      } else if (rpc === 'get_delivery_attention') {
        expect(access).toBe('member')
        expect(restaurants.map(row => row.id)).toContain(args.p_restaurant_id)
        attention.push(args)
        const rows = args.p_restaurant_id === secondCommerce ? [] : groups[args.p_group as Group]
        json = { today, count: rows.length, rows: rows.slice(args.p_offset, args.p_offset + 10) }
      }
    } else if (request.method() === 'GET') {
      if (endpoint === '/auth/v1/user') json = user
      if (endpoint === '/rest/v1/profiles') json = { id: userId, full_name: 'Marina Prado', email: user.email, active: true }
      if (endpoint === '/rest/v1/restaurant_members') json = memberships
      if (endpoint === '/rest/v1/restaurants') json = restaurants.find(row => 'eq.' + row.id === url.searchParams.get('id'))
      if (endpoint === '/rest/v1/orders' && url.searchParams.get('id') === 'eq.' + pending.id) {
        expect(url.searchParams.get('restaurant_id')).toBe('eq.' + firstCommerce)
        json = detail
      }
      if (['/rest/v1/order_events', '/rest/v1/order_items'].includes(endpoint)) {
        expect(url.searchParams.get('restaurant_id')).toBe('eq.' + firstCommerce)
        json = []
      }
    }
    if (json === undefined) {
      unexpected.push(request.method() + ' ' + endpoint)
      return route.fulfill({ status: 403, json: { message: 'Solicitud no autorizada por el escenario ficticio' } })
    }
    return route.fulfill({ json })
  })
  return { reports, attention, unexpected, failures }
}
