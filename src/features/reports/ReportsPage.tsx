import { useEffect, useState, type FormEvent } from 'react'
import { ArrowDown, CalendarDays, Clock3, PackageCheck, ReceiptText, Wallet } from 'lucide-react'
import { Link, useSearchParams } from 'react-router'
import { AdminLoading, InlineFeedback } from '../../components/AdminFeedback'
import { AdminMetric } from '../../components/AdminMetric'
import { ErrorPanel } from '../../components/Feedback'
import { FilterBar } from '../../components/FilterBar'
import { PageHeader } from '../../components/PageHeader'
import { formatMoney } from '../../lib/money'
import { addLocalDateDays, dateInTimeZone } from '../../lib/timezone'
import { useRestaurantScope } from '../restaurants/RestaurantScope'
import { useRestaurant, type RestaurantRow } from '../restaurants/useRestaurant'
import { AmountChart, ProductRanking } from './ReportCharts'
import { DeliveryAttention } from './DeliveryAttention'
import {
  averageCents, changeLabel, formatDuration, formatRange, previousRange, rangeError, useDeliveryReport, useStoreOperationsReport,
  type DateRange, type DeliveryReport,
} from './reportData'
import './reports.css'

const periods = [
  { key: '7', label: 'Últimos 7 días' }, { key: '30', label: 'Últimos 30 días' }, { key: 'custom', label: 'Personalizado' },
] as const

function CustomDates({ initial, apply }: { initial: DateRange; apply: (range: DateRange) => void }) {
  const [draft, setDraft] = useState(initial)
  const error = rangeError(draft)
  function submit(event: FormEvent) {
    event.preventDefault()
    if (!error) apply(draft)
  }
  return <form className="report-custom" onSubmit={submit}>
    <label className="field"><span>Desde</span><input type="date" value={draft.from} required
      onChange={event => setDraft({ ...draft, from: event.target.value })} /></label>
    <label className="field"><span>Hasta</span><input type="date" value={draft.to} required
      onChange={event => setDraft({ ...draft, to: event.target.value })} /></label>
    <button className="button-secondary" disabled={Boolean(error)}>Aplicar</button>
    {error && <p role="status">{error}</p>}
  </form>
}

function Summary({ report, restaurant }: { report: DeliveryReport; restaurant: RestaurantRow }) {
  const [choice, setChoice] = useState('')
  const currencies = [...new Set([...report.current.amounts, ...report.previous.amounts].map(row => row.currency))]
  const main = currencies.includes(restaurant.currency_code) ? restaurant.currency_code : currencies[0] ?? restaurant.currency_code
  const currency = currencies.includes(choice) ? choice : main
  const { locale } = restaurant
  const current = report.current.amounts.find(row => row.currency === currency)
  const previous = report.previous.amounts.find(row => row.currency === currency)
  const amount = BigInt(current?.amountCents ?? '0')
  const priorAmount = BigInt(previous?.amountCents ?? '0')
  const ticket = averageCents(amount, current?.deliveries ?? 0)
  const priorTicket = averageCents(priorAmount, previous?.deliveries ?? 0)
  const money = (value: bigint | null) => value === null ? '—' : formatMoney(value.toString(), currency, locale)
  const metrics = [
    { label: 'Importe entregado', value: money(amount), prior: money(priorAmount), change: changeLabel(amount, priorAmount, locale), icon: Wallet },
    { label: 'Entregas vigentes', value: report.current.deliveries.toLocaleString(locale), prior: report.previous.deliveries.toLocaleString(locale),
      change: changeLabel(BigInt(report.current.deliveries), BigInt(report.previous.deliveries), locale), icon: PackageCheck },
    { label: 'Ticket promedio', value: money(ticket), prior: money(priorTicket), change: changeLabel(ticket, priorTicket, locale), icon: ReceiptText },
  ]
  return <>
    <section className="report-summary" aria-label="Indicadores de entregas vigentes">
      {currencies.length > 1 && <label className="field report-currency">
        <span>Moneda de los importes</span>
        <select value={currency} onChange={event => setChoice(event.target.value)}>
          {currencies.map(code => <option key={code}>{code}</option>)}
        </select></label>}
      <div className="report-stats">
        {metrics.map((metric, index) => <div key={metric.label} className="surface-card report-stat">
          <AdminMetric label={metric.label} value={metric.value} icon={metric.icon} amount={index !== 1} />
          <div className="report-stat-comparison">
            {metric.change && <span className="report-change">{metric.change}</span>}
            <span>Anterior: {metric.prior}</span>
          </div>
        </div>)}
      </div>
      <p className="report-criteria">Por fecha de entrega. El importe expresa el valor de los pedidos entregados y puede incluir saldos pendientes de cobro.
        {currencies.length > 1 && ' La cantidad de entregas incluye todas las monedas.'}</p>
    </section>
    <div className="report-charts">
      <AmountChart key={`${report.from}/${report.to}/${currency}`} report={report} currency={currency} locale={locale} />
      <ProductRanking key={`${report.from}/${report.to}`} products={report.products} locale={locale} />
    </div>
  </>
}

function StoreOperationsSummary({ restaurant, range }: { restaurant: RestaurantRow; range: DateRange }) {
  const query = useStoreOperationsReport(restaurant.id, range, restaurant.store_enabled)
  const { locale } = restaurant
  if (!restaurant.store_enabled) return null

  const metrics = query.data ? [
    { title: 'Tiempo hasta aceptar', details: 'Desde la creación hasta la aceptación.', value: query.data.acceptance },
    { title: 'Tiempo hasta entregar', details: 'Desde la aceptación hasta la entrega.', value: query.data.delivery },
  ] : []
  return <section className="surface-card report-panel report-operations" aria-labelledby="report-operations-title">
    <div className="report-panel-heading"><div>
      <h2 id="report-operations-title">Operación de la tienda</h2>
      <p>Promedios de pedidos aceptados o entregados durante el período elegido.</p>
    </div></div>
    {query.isPending ? <AdminLoading label="Cargando tiempos y cobros…" variant="list" /> :
      query.isError || !query.data ? <InlineFeedback tone="error">No se pudieron cargar los tiempos y cobros. <button type="button" className="underline" onClick={() => void query.refetch()}>Reintentar</button></InlineFeedback> :
        <>
          <dl className="report-operation-metrics">
            {metrics.map(({ title, details, value }) => <div key={title}>
              <dt>{title}</dt>
              <dd className="report-operation-value">{value.averageSeconds === null ? 'Sin tiempos comparables' : formatDuration(value.averageSeconds, locale)}</dd>
              <dd>{details} {value.samples.toLocaleString(locale)} de {value.eligible.toLocaleString(locale)} casos con tiempos válidos.</dd>
            </div>)}
          </dl>
          <h3 className="report-operation-title">Cobros registrados de pedidos entregados</h3>
          <p className="report-criteria">Por fecha de entrega. Se cuentan los cobros en línea verificados. Los pagos manuales figuran sin registro cuando hay un importe por cobrar.</p>
          {query.data.collection.length ? <ul className="report-operation-list">
            {query.data.collection.map(row => {
              const value = row.amountCents !== null ? formatMoney(row.amountCents, row.currency, locale) :
                row.unrecorded > 0 ? 'Sin registro' : 'No aplica'
              return <li key={row.currency}>
                <strong>{row.currency} · {value}</strong>
                <span>{row.recorded.toLocaleString(locale)} con cobro verificado · {row.unrecorded.toLocaleString(locale)} sin registro · {row.notApplicable.toLocaleString(locale)} sin importe por cobrar</span>
              </li>
            })}
          </ul> : <p className="report-empty">No hay entregas vigentes de la tienda en este período.</p>}
        </>}
  </section>
}

function ReportWorkspace({ restaurant }: { restaurant: RestaurantRow }) {
  const [params, setParams] = useSearchParams()
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  const today = dateInTimeZone(now, restaurant.timezone)
  const mode = periods.find(period => period.key === params.get('periodo'))?.key ?? '7'
  const preset = { from: addLocalDateDays(today, mode === '30' ? -29 : -6), to: today }
  const custom = { from: params.get('desde') ?? preset.from, to: params.get('hasta') ?? preset.to }
  const range = mode === 'custom' && !rangeError(custom) ? custom : preset
  const query = useDeliveryReport(restaurant.id, range)
  const prior = previousRange(range)
  const offset = new Intl.DateTimeFormat(restaurant.locale, { timeZone: restaurant.timezone, timeZoneName: 'shortOffset' })
    .formatToParts(now).find(part => part.type === 'timeZoneName')?.value
  function applyCustom(dates: DateRange) {
    setParams({ periodo: 'custom', desde: dates.from, hasta: dates.to }, { replace: true })
  }
  return <div className="admin-reports">
    <PageHeader title="Reportes" description="Entregas, productos y pedidos por coordinar."
      actions={<><Link className="button-secondary" to="/admin/pedidos">Exportar CSV desde Pedidos</Link>
        <a className="button-secondary" href="#por-atender">Por atender<ArrowDown size={16} aria-hidden /></a></>} />
    <FilterBar className="report-filters">
      <div className="report-filter-top">
        <div className="report-presets" role="group" aria-label="Período del reporte">
          {periods.map(period => <button type="button" key={period.key} className="button-secondary"
            aria-pressed={mode === period.key} onClick={() => {
              if (period.key === 'custom') applyCustom(range)
              else setParams({ periodo: period.key }, { replace: true })
            }}>{period.label}</button>)}
        </div>
        <span className="report-timezone" title={restaurant.timezone}><Clock3 size={14} aria-hidden />Horario del comercio · {offset}</span>
      </div>
      {mode === 'custom' && <CustomDates key={`${custom.from}/${custom.to}`} initial={custom} apply={applyCustom} />}
      <div className="report-range"><CalendarDays size={15} aria-hidden />
        <strong>{formatRange(range, restaurant.locale, true)}</strong>
        <span>Comparado con {formatRange(prior, restaurant.locale, true)}</span>
      </div>
    </FilterBar>
    {query.isPending ? <AdminLoading label="Cargando entregas del período…" /> :
      query.isError ? <InlineFeedback tone="error">No se pudieron cargar las entregas del período. <button className="underline" onClick={() => void query.refetch()}>Reintentar</button></InlineFeedback> :
        <Summary report={query.data} restaurant={restaurant} />}
    <StoreOperationsSummary restaurant={restaurant} range={range} />
    <DeliveryAttention restaurantId={restaurant.id} store={restaurant.store_enabled} stock={restaurant.inventory_mode === 'enforced'} locale={restaurant.locale} today={today} />
  </div>
}

export function ReportsPage() {
  const { selected, loading } = useRestaurantScope()
  const restaurant = useRestaurant(selected?.id)
  if (restaurant.isLoading || loading) return <AdminLoading label="Cargando reportes…" />
  if (!selected || restaurant.isError || !restaurant.data) return <ErrorPanel>{restaurant.error?.message ?? 'Seleccioná un comercio para ver sus reportes.'}</ErrorPanel>
  return <ReportWorkspace key={restaurant.data.id} restaurant={restaurant.data} />
}
