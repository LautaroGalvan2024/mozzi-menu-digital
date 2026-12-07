import { useId, useState } from 'react'
import { ArrowRight, Boxes, ChevronDown } from 'lucide-react'
import { Link } from 'react-router'
import { AdminLoading, InlineFeedback } from '../../components/AdminFeedback'
import { attentionPageSize, formatRange, useDeliveryAttention, type AttentionGroup } from './reportData'

const groups = [
  { key: 'today', title: 'Para coordinar hoy', empty: 'No hay pedidos pendientes con estimación para hoy o días anteriores.' },
  { key: 'upcoming', title: 'Próximas entregas', empty: 'No hay pedidos pendientes con una fecha estimada futura.' },
  { key: 'undated', title: 'Sin fecha estimada', empty: 'No hay pedidos pendientes sin fecha estimada.' },
] as const

function Group({ group, title, empty, restaurantId, locale, today }: {
  group: AttentionGroup; title: string; empty: string; restaurantId: string; locale: string; today: string
}) {
  const [open, setOpen] = useState(group === 'today')
  const [offset, setOffset] = useState(0)
  const id = useId()
  const query = useDeliveryAttention(restaurantId, group, offset, today)
  const result = query.data
  return <div className="report-group">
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
              const estimated = order.estimatedDate
              const past = estimated !== null && estimated < result.today
              const when = estimated === null ? 'Sin estimación' : estimated === result.today ? 'Estimada para hoy' :
                `${past ? 'Estimación pasada' : 'Estimada'} · ${formatRange({ from: estimated, to: estimated }, locale, true)}`
              return <li key={order.id}>
                <Link to={`/admin/pedidos/${order.id}`} aria-label={`Ver pedido ${order.number} de ${order.customer}`}>
                  <strong>{order.number}</strong><span className="report-customer">{order.customer}</span>
                  <span className="report-order-state">{order.status === 'accepted' ? 'Aceptado' : 'Por aceptar'}</span>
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

export function DeliveryAttention({ restaurantId, locale, stock, today }: {
  restaurantId: string; locale: string; stock: boolean; today: string
}) {
  return <section id="por-atender" tabIndex={-1} className="surface-card report-panel report-attention" aria-labelledby="report-attention-title">
    <div className="report-panel-heading"><div>
      <h2 id="report-attention-title">Por atender</h2>
      <p>Situación actual · Incluye pedidos pendientes de cualquier período.</p>
    </div>
      {stock && <Link className="button-secondary" to="/admin/pedidos?reservas=revisar"><Boxes size={16} aria-hidden />Reservas para revisar</Link>}
    </div>
    {groups.map(group => <Group key={group.key} group={group.key} title={group.title} empty={group.empty}
      restaurantId={restaurantId} locale={locale} today={today} />)}
    <p className="report-attention-note">Las fechas de entrega son estimaciones pendientes de confirmación.</p>
  </section>
}
