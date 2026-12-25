import { useEffect, useState } from 'react'
import { Bookmark, Pencil, Plus } from 'lucide-react'
import { formatMoney } from '../../lib/money'
import { AccountRepeatReview, type RepeatTarget } from './AccountRepeatReview'
import { HabitEditor, type HabitDraft } from './HabitEditor'
import type { AccountRequest, Habit, OrderSummary } from './api'
import './order-history.css'

const statusLabels: Record<string, string> = {
  generated: 'Generado', whatsapp_opened: 'Pendiente de aceptación', accepted: 'Aceptado',
  completed: 'Entregado', cancelled: 'Cancelado', expired: 'Vencido',
}

type HistoryView = { edit: HabitDraft } | { review: RepeatTarget }

function OrderCard({ order, open }: { order: OrderSummary; open: (view: HistoryView) => void }) {
  const [expanded, setExpanded] = useState(false)
  const date = new Intl.DateTimeFormat(order.locale, { dateStyle: 'medium' }).format(new Date(order.createdAt))
  const money = (value: number) => formatMoney(value, order.currencyCode, order.locale)
  return <article className="history-panel" aria-label={`Pedido ${order.displayNumber}`}>
    <div className="history-split">
      <div>
        <h3>{order.displayNumber}</h3>
        <p><time dateTime={order.createdAt}>{date}</time> · {statusLabels[order.status] ?? 'Registrado'}</p>
      </div>
      <strong>{money(order.totalCents)}</strong>
    </div>
    <details onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary>Ver productos ({order.items.length})</summary>
      {expanded && <ul>{order.items.map((item, index) =>
        <li className="history-line" key={index}><span>{item.quantity} × {item.name}</span><span>{money(item.lineTotalCents)}</span></li>,
      )}</ul>}
    </details>
    <div className="history-actions">
      <button type="button" className="button-primary" onClick={() => open({ review: { actionId: order.actionId } })}>Volver a pedir</button>
      <button type="button" className="button-secondary" onClick={() => open({ edit: { items: order.items } })}>
        <Bookmark aria-hidden size={16} />Guardar como habitual
      </button>
    </div>
  </article>
}

export default function OrderHistory({ slug, request }: { slug: string; request: AccountRequest }) {
  const [orders, setOrders] = useState<OrderSummary[]>([])
  const [habits, setHabits] = useState<Habit[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [page, setPage] = useState({ offset: 0 })
  const [view, setView] = useState<HistoryView>()
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)

  useEffect(() => {
    let cancelled = false
    setBusy(true)
    setError('')
    void request({ action: 'history', offset: page.offset }).then(data => {
      if (cancelled) return
      setOrders(current => {
        const preceding = current.slice(0, page.offset)
        const seen = new Set(preceding.map(order => order.actionId))
        return [...preceding, ...data.orders.filter(order => !seen.has(order.actionId))]
      })
      setHasMore(data.hasMore)
      setHabits(data.habits)
    }).catch(reason => {
      if (!cancelled) setError(reason instanceof Error ? reason.message : 'No pudimos consultar tus pedidos.')
    }).finally(() => { if (!cancelled) setBusy(false) })
    return () => { cancelled = true }
  }, [request, page])

  function open(next: HistoryView) {
    setNotice('')
    setView(next)
  }

  function close(message?: string) {
    setView(undefined)
    if (message) {
      setNotice(message)
      setPage({ offset: 0 })
    }
  }

  return <div className="order-history">
    {view && 'review' in view ? <AccountRepeatReview slug={slug} request={request} target={view.review} close={close} />
      : view && 'edit' in view ? <HabitEditor slug={slug} draft={view.edit} request={request} close={close} reload={() => setPage({ offset: 0 })} />
      : <>
        {notice && <p className="history-offer" role="status">{notice}</p>}
        <section aria-label="Mis habituales">
          <div className="history-split">
            <h2>Mis habituales</h2>
            <button className="history-link" type="button" onClick={() => open({ edit: { items: [] } })}>
              <Plus size={16} aria-hidden />Nuevo habitual
            </button>
          </div>
          {!busy && !error && !habits.length && <p>Guardá una lista de productos para volver a pedirlos cuando quieras.</p>}
          {habits.map(habit => <article className="history-panel" key={habit.id} aria-label={habit.name}>
            <div className="history-split">
              <h3>{habit.name}</h3>
              <button type="button" className="history-link" onClick={() => open({ edit: { items: habit.items, habit } })}>
                <Pencil size={15} aria-hidden />Editar
              </button>
            </div>
            <p>{habit.items.slice(0, 3).map(item => `${item.quantity} × ${item.name}`).join(' · ')}
              {habit.items.length > 3 && ` y ${habit.items.length - 3} más`}</p>
            <div className="history-actions">
              <button type="button" className="button-primary" onClick={() => open({ review: { habitId: habit.id } })}>Volver a pedir</button>
            </div>
          </article>)}
        </section>
        <section aria-label="Historial de pedidos">
          <h2>Historial de pedidos</h2>
          {orders.map(order => <OrderCard key={order.actionId} order={order} open={open} />)}
          {!busy && !error && !orders.length && <p>Acá vas a ver los pedidos que guardes en esta tienda.</p>}
          {busy ? <p role="status">Cargando tus pedidos…</p> : error ? <>
            <p role="alert" className="form-error">{error}</p>
            <button type="button" className="button-secondary" onClick={() => setPage({ ...page })}>Reintentar</button>
          </> : hasMore && <button type="button" className="button-secondary" onClick={() => setPage({ offset: orders.length })}>Ver más pedidos</button>}
        </section>
      </>}
  </div>
}
