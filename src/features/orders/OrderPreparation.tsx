import { Check, ClipboardList, Printer, TriangleAlert } from 'lucide-react'
import { useId, useState } from 'react'
import { createPortal } from 'react-dom'
import type { z } from 'zod'
import type { itemOptionSchema, itemSchema } from './orderSchemas'
import './order-preparation.css'

type LineState = 'prepared' | 'shortage'
type LineStates = Record<string, LineState>
type Item = z.infer<typeof itemSchema>
type Option = z.infer<typeof itemOptionSchema>

function readProgress(key: string, items: Item[]): LineStates {
  try {
    const stored: unknown = JSON.parse(window.sessionStorage.getItem(key) ?? '{}')
    if (!stored || typeof stored !== 'object') return {}
    const records = stored as Record<string, unknown>
    return Object.fromEntries(items.flatMap(({ id }) => {
      const state = records[id]
      return state === 'prepared' || state === 'shortage' ? [[id, state]] : []
    }))
  } catch {
    return {}
  }
}

export function OrderPreparation({ restaurantId, orderId, orderNumber, items, options }: {
  restaurantId: string
  orderId: string
  orderNumber: string
  items: Item[]
  options: Option[]
}) {
  const panelId = useId()
  const key = `mozzi:order-preparation:v1:${restaurantId}:${orderId}`
  const [opened, setOpened] = useState(false)
  const [progress, setProgress] = useState(() => readProgress(key, items))
  const [storageUnavailable, setStorageUnavailable] = useState(false)

  const prepared = items.filter(item => progress[item.id] === 'prepared').length
  const shortages = items.filter(item => progress[item.id] === 'shortage').length
  const optionsByItem = new Map<string, Option[]>()
  for (const option of options) {
    const current = optionsByItem.get(option.order_item_id)
    if (current) current.push(option)
    else optionsByItem.set(option.order_item_id, [option])
  }

  function toggle(itemId: string, nextState: LineState) {
    const next = { ...progress }
    if (next[itemId] === nextState) delete next[itemId]
    else next[itemId] = nextState
    setProgress(next)
    try {
      window.sessionStorage.setItem(key, JSON.stringify(next))
    } catch {
      setStorageUnavailable(true)
    }
  }

  function renderItem(item: Item, printable: boolean) {
    const status = progress[item.id]
    const variant = Object.entries(item.variant_attributes_snapshot)
      .map(([attribute, value]) => `${attribute}: ${value}`).join(' · ')

    return <li key={item.id} className="order-prep-line">
      <div className="order-prep-product">
        <strong>{item.quantity} × {item.product_name_snapshot}</strong>
        {item.product_code_snapshot ? <p>Código: {item.product_code_snapshot}</p> : null}
        {variant ? <p>{variant}</p> : null}
        {optionsByItem.get(item.id)?.map(option =>
          <p key={option.id}>{option.group_name_snapshot}: {option.option_name_snapshot}</p>,
        )}
        {item.notes ? <p>Nota: {item.notes}</p> : null}
      </div>
      {printable ? <p className="order-prep-print-status">
        {status === 'prepared' ? '☑ Preparado' : status === 'shortage' ? '☒ Faltante' : '☐ Pendiente'}
      </p> : <div className="order-prep-actions" role="group" aria-label={`${item.product_name_snapshot}${variant ? ` · ${variant}` : ''}`}>
        <button type="button" className="button-secondary" aria-pressed={status === 'prepared'} onClick={() => toggle(item.id, 'prepared')}>
          <Check aria-hidden="true" /> Preparado
        </button>
        <button type="button" className="button-secondary" aria-pressed={status === 'shortage'} onClick={() => toggle(item.id, 'shortage')}>
          <TriangleAlert aria-hidden="true" /> Faltante
        </button>
      </div>}
    </li>
  }

  return <section className="form-card order-prep">
    <button type="button" className="button-secondary" aria-expanded={opened} aria-controls={panelId} onClick={() => setOpened(!opened)}>
      <ClipboardList aria-hidden="true" /> Preparar pedido
    </button>
    <div id={panelId} hidden={!opened}>
      {opened ? <>
        <p className="order-prep-help">Esta lista no modifica el pedido, el stock ni la entrega. {storageUnavailable
          ? 'No pudimos guardar las marcas. Se pierden al salir de esta vista.'
          : 'Las marcas quedan en esta pestaña y no se comparten con otros equipos.'}</p>
        <div className="order-prep-toolbar">
          <p role="status">{prepared} de {items.length} líneas preparadas · {shortages} con faltantes</p>
          <button type="button" className="button-secondary" disabled={!items.length} onClick={() => window.print()}>
            <Printer aria-hidden="true" /> Imprimir lista
          </button>
        </div>
        {items.length ? <ul className="order-prep-list">{items.map(item => renderItem(item, false))}</ul>
          : <p>No hay productos para preparar.</p>}
        {items.length ? createPortal(
          <article className="order-prep-print">
            <h1>Preparación del pedido {orderNumber}</h1>
            <p>Lista interna. No acredita entrega ni cobro.</p>
            <ul className="order-prep-list">{items.map(item => renderItem(item, true))}</ul>
          </article>,
          document.body,
        ) : null}
      </> : null}
    </div>
  </section>
}
