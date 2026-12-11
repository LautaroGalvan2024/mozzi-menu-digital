import { useId, useState } from 'react'
import { ArrowRight, Boxes, ChevronDown } from 'lucide-react'
import { Link } from 'react-router'
import { AdminLoading, InlineFeedback } from '../../components/AdminFeedback'
import { useSharedPreparationQueue } from '../orders/shared-order-preparation'
import { attentionPageSize, formatRange, useDeliveryAttention, useStoreOperationsAttention, type AttentionGroup, type StoreAttention } from './reportData'

const groups = [
  { key: 'today', title: 'Para coordinar hoy', empty: 'No hay pedidos pendientes con estimación para hoy o días anteriores.' },
  { key: 'upcoming', title: 'Próximas entregas', empty: 'No hay pedidos pendientes con una fecha estimada futura.' },
  { key: 'undated', title: 'Sin fecha estimada', empty: 'No hay pedidos pendientes sin fecha estimada.' },
] as const

function Group({ group, title, empty, restaurantId, locale, today, showPreparation }: {
  group: AttentionGroup; title: string; empty: string; restaurantId: string; locale: string; today: string; showPreparation: boolean
}) {
  const [open, setOpen] = useState(group === 'today')
  const [offset, setOffset] = useState(0)
  const id = useId()
  const query = useDeliveryAttention(restaurantId, group, offset, today)
  const result = query.data
  const orderIds = open && showPreparation ? (result?.rows ?? []).filter(order => order.status === 'accepted').map(order => order.id) : []
  const preparation = useSharedPreparationQueue(restaurantId, orderIds)
  const preparationOrders = preparation.data?.enabled ? preparation.data.orders : []
  return <div className="report-group" data-group={group}>
    <h3><button type="button" className="report-group-toggle" aria-expanded={open} aria-controls={id}
      onClick={() => setOpen(!open)}>
      <span>{title}</span>
      {result && <span className="report-group-count">{result.count.toLocaleString(locale)}</span>}
      <ChevronDown size={16} aria-hidden />
    </button></h3>
    <div id={id} hidden={!open}>
      {query.isPending ? <AdminLoading label="Cargando pendientes…" variant="list" /> :
        query.isError || !result ? <InlineFeedback tone="error">No se pudieron cargar estos pedidos. <button className="underline" onClick={() => void query.refetch()}>Reintentar</button></InlineFeedback> :
          result.rows.length ? <ul className="report-orders">
            {result.rows.map(order => {
              const progress = preparationOrders.find(item => item.orderId === order.id)
              const estimated = order.estimatedDate
              const past = estimated !== null && estimated < result.today
              const when = estimated === null ? 'Sin estimación' : estimated === result.today ? 'Estimada para hoy' :
                `${past ? 'Estimación pasada' : 'Estimada'} · ${formatRange({ from: estimated, to: estimated }, locale, true)}`
              return <li key={order.id}>
                <Link to={`/admin/pedidos/${order.id}`} aria-label={`Ver pedido ${order.number} de ${order.customer}`}>
                  <strong>{order.number}</strong><span className="report-customer">{order.customer}</span>
                  <span className="report-order-state">{order.status === 'accepted' ? 'Aceptado' : 'Por aceptar'}
                    {progress && progress.total > 0 && <small className="report-preparation-progress">
                      {progress.prepared.toLocaleString(locale)}/{progress.total.toLocaleString(locale)} preparados
                      {progress.shortages > 0 && ' · ' + progress.shortages.toLocaleString(locale) + ' con faltante'}
                    </small>}
                  </span>
                  <span className="report-order-date" data-past={past}>{when}</span>
                  <ArrowRight size={15} aria-hidden />
                </Link>
              </li>
            })}
          </ul> : <p className="report-empty">{result.count ? 'Esta página ya no tiene pedidos.' : empty}</p>}
      {result && (offset > 0 || result.count > attentionPageSize) && <div className="report-pagination">
        <span>{result.rows.length ? `${offset + 1}–${offset + result.rows.length} de ${result.count}` : `${result.count} pendientes`}</span>
        <button className="button-secondary" disabled={!offset} onClick={() => setOffset(Math.max(0, offset - attentionPageSize))}>Anterior</button>
        <button className="button-secondary" disabled={offset + attentionPageSize >= result.count} onClick={() => setOffset(offset + attentionPageSize)}>Siguiente</button>
      </div>}
    </div>
  </div>
}

function StoreAttentionSummary({ data, locale }: { data: StoreAttention; locale: string }) {
  const { zones, shortages } = data
  return <div className="report-attention-overview">
    <section aria-labelledby="report-coordination-heading">
      <h3 id="report-coordination-heading" className="report-operation-title">Entregas pendientes por zona</h3>
      <p className="report-criteria">Fecha acordada no registrada. El sistema guarda solo una estimación cuando está disponible.</p>
      {zones.length ? <ul className="report-operation-list">
        {zones.map(zone => <li key={zone.id ?? 'without-zone'}>
          <strong>{zone.name} · {zone.total.toLocaleString(locale)} pedidos</strong>
          <span>{zone.withEstimate.toLocaleString(locale)} con estimación · {zone.withoutEstimate.toLocaleString(locale)} sin estimación</span>
        </li>)}
      </ul> : <p className="report-empty">No hay entregas pendientes de la tienda.</p>}
    </section>
    <section aria-labelledby="report-shortages-heading">
      <h3 id="report-shortages-heading" className="report-operation-title">Faltantes registrados en preparación</h3>
      {!shortages.enabled ? <p className="report-empty">La preparación compartida está desactivada en este comercio.</p> :
        shortages.lines === 0 ? <p className="report-empty">No hay líneas marcadas con faltantes en pedidos aceptados.</p> :
          <>
            <p className="report-criteria">{shortages.lines.toLocaleString(locale)} líneas con faltante en {shortages.orders.toLocaleString(locale)} pedidos aceptados.</p>
            <ul className="report-operation-list">
              {shortages.products.map((product, index) => <li key={product.sku + ':' + index}>
                <strong>{product.name} · {product.sku}</strong>
                <span>{Object.values(product.variant).join(' · ')}{Object.keys(product.variant).length > 0 && ' · '}{product.lines.toLocaleString(locale)} líneas marcadas</span>
              </li>)}
            </ul>
            {shortages.products.length === 20 && <p className="report-criteria">Se muestran hasta 20 productos, ordenados por cantidad de líneas marcadas.</p>}
          </>}
    </section>
  </div>
}

export function DeliveryAttention({ restaurantId, locale, stock, store, today }: {
  restaurantId: string; locale: string; stock: boolean; store: boolean; today: string
}) {
  const storeAttention = useStoreOperationsAttention(restaurantId, store)
  return <section id="por-atender" tabIndex={-1} className="surface-card report-panel report-attention" aria-labelledby="report-attention-title">
    <div className="report-panel-heading"><div>
      <h2 id="report-attention-title">Por atender</h2>
      <p>Situación actual · Incluye pedidos pendientes de cualquier período.</p>
    </div>
      {stock && <Link className="button-secondary" to="/admin/pedidos?reservas=revisar"><Boxes size={16} aria-hidden />Reservas para revisar</Link>}
    </div>
    {store && (storeAttention.isPending ? <AdminLoading label="Cargando situación actual de la tienda…" variant="list" /> :
      storeAttention.isError || !storeAttention.data ?
        <InlineFeedback tone="error">No se pudo cargar la situación actual de la tienda. <button type="button" className="underline" onClick={() => void storeAttention.refetch()}>Reintentar</button></InlineFeedback> :
        <StoreAttentionSummary data={storeAttention.data} locale={locale} />)}
    {groups.map(group => <Group key={group.key} group={group.key} title={group.title} empty={group.empty}
      restaurantId={restaurantId} locale={locale} today={today} showPreparation={storeAttention.data?.shortages.enabled === true} />)}
    <p className="report-attention-note">Las fechas de entrega son estimaciones pendientes de confirmación.</p>
  </section>
}
