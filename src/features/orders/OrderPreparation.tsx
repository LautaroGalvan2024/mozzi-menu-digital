import { useQueryClient } from '@tanstack/react-query'
import { Check, ClipboardList, Printer, RefreshCw, TriangleAlert } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { z } from 'zod'
import { queryKeys } from '../../lib/queryKeys'
import type { itemOptionSchema, itemSchema } from './orderSchemas'
import { preparationDetailKey, preparationQueueKey, savePreparationItem, useSharedOrderPreparation, type PreparationResponse, type PreparationState } from './shared-order-preparation'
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

export function OrderPreparation({ restaurantId, orderId, orderNumber, items, options, initiallyOpen = false }: {
  restaurantId: string
  orderId: string
  orderNumber: string
  items: Item[]
  options: Option[]
  initiallyOpen?: boolean
}) {
  const panelId = useId()
  const headingRef = useRef<HTMLButtonElement>(null)
  const savingRef = useRef(false)
  const client = useQueryClient()
  const key = `mozzi:order-preparation:v1:${restaurantId}:${orderId}`
  const [opened, setOpened] = useState(initiallyOpen)
  const [localProgress, setLocalProgress] = useState(() => readProgress(key, items))
  const [localRequested, setLocalRequested] = useState(false)
  const [storageUnavailable, setStorageUnavailable] = useState(false)
  const [saving, setSaving] = useState(false)
  const [refreshRequired, setRefreshRequired] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const shared = useSharedOrderPreparation(restaurantId, orderId, opened && !localRequested)
  const sharedSnapshot = !shared.isError && shared.data?.enabled ? shared.data : null
  const local = localRequested || (!shared.isError && shared.data?.enabled === false)
  const sharedById = new Map(sharedSnapshot?.items.map(item => [item.orderItemId, item]))

  const stateFor = (itemId: string) => local ? localProgress[itemId] : sharedById.get(itemId)?.state
  const prepared = items.filter(item => stateFor(item.id) === 'prepared').length
  const shortages = items.filter(item => stateFor(item.id) === 'shortage').length
  const optionsByItem = new Map<string, Option[]>()
  for (const option of options) {
    const current = optionsByItem.get(option.order_item_id)
    if (current) current.push(option)
    else optionsByItem.set(option.order_item_id, [option])
  }

  useEffect(() => {
    if (!initiallyOpen) return
    headingRef.current?.focus({ preventScroll: true })
    headingRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [initiallyOpen])

  function toggleLocal(itemId: string, nextState: LineState) {
    const next = { ...localProgress }
    if (next[itemId] === nextState) delete next[itemId]
    else next[itemId] = nextState
    setLocalProgress(next)
    try {
      window.sessionStorage.setItem(key, JSON.stringify(next))
    } catch {
      setStorageUnavailable(true)
    }
  }

  async function refresh() {
    setLocalRequested(false)
    const result = await shared.refetch()
    if (!result.isSuccess) return
    setRefreshRequired(false)
    setNotice(null)
  }

  async function toggle(itemId: string, nextState: LineState) {
    if (local) { toggleLocal(itemId, nextState); return }
    const current = sharedById.get(itemId)
    if (!current || savingRef.current || refreshRequired) return
    savingRef.current = true
    setSaving(true)
    setNotice(null)
    const queryKey = preparationDetailKey(restaurantId, orderId)
    try {
      const targetState: PreparationState = current.state === nextState ? 'pending' : nextState
      const { outcome, item } = await savePreparationItem(restaurantId, orderId, current, targetState)
      await client.cancelQueries({ queryKey, exact: true })
      client.setQueryData<PreparationResponse>(queryKey, snapshot => snapshot?.enabled ? {
        ...snapshot,
        items: snapshot.items.map(previous => previous.orderItemId === item.orderItemId && previous.revision <= item.revision ? item : previous),
      } : snapshot)
      if (outcome === 'conflict') setNotice('Otro operador actualizó esta línea. Cargamos la marca vigente. Revisala antes de volver a cambiarla.')
      void client.invalidateQueries({ queryKey: preparationQueueKey(restaurantId) })
      void client.invalidateQueries({ queryKey: queryKeys.storeOperationsAttention(restaurantId) })
      void client.invalidateQueries({ queryKey, exact: true })
    } catch {
      setNotice('No pudimos confirmar el guardado. Actualizá la lista antes de volver a marcar.')
      setRefreshRequired(true)
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  function renderItem(item: Item, printable: boolean) {
    const status = stateFor(item.id)
    const sharedItem = local ? null : sharedById.get(item.id)
    const canMark = local || Boolean(sharedItem && !saving && !refreshRequired)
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
        {!printable && sharedItem?.updatedAt ? <p className="text-stone-600">
          Último cambio <time dateTime={sharedItem.updatedAt}>{new Date(sharedItem.updatedAt).toLocaleString('es-AR')}</time>{sharedItem.updatedBy ? ` · Usuario …${sharedItem.updatedBy.slice(-8)}` : ''}
        </p> : null}
      </div>
      {printable ? <p className="order-prep-print-status">
        {status === 'prepared' ? '☑ Preparado' : status === 'shortage' ? '☒ Faltante' : '☐ Pendiente'}
      </p> : <div className="order-prep-actions" role="group" aria-label={`${item.product_name_snapshot}${variant ? ` · ${variant}` : ''}`}>
        <button type="button" className="button-secondary" disabled={!canMark} aria-pressed={status === 'prepared'} onClick={() => void toggle(item.id, 'prepared')}>
          <Check aria-hidden="true" /> Preparado
        </button>
        <button type="button" className="button-secondary" disabled={!canMark} aria-pressed={status === 'shortage'} onClick={() => void toggle(item.id, 'shortage')}>
          <TriangleAlert aria-hidden="true" /> Faltante
        </button>
      </div>}
    </li>
  }

  return <section id="preparacion" className="form-card order-prep scroll-mt-20">
    <button ref={headingRef} type="button" className="button-secondary" aria-expanded={opened} aria-controls={panelId} onClick={() => setOpened(!opened)}>
      <ClipboardList aria-hidden="true" /> Preparar pedido
    </button>
    <div id={panelId} hidden={!opened}>
      {opened && !local && shared.isPending ? <p role="status" className="order-prep-help">Cargando preparación…</p> : null}
      {opened && !local && shared.isError ? <div className="order-prep-help">
        <p role="alert">No se pudo cargar la preparación compartida.</p>
        <div className="order-prep-actions mt-2">
          <button type="button" className="button-secondary" disabled={shared.isFetching} onClick={() => void refresh()}>Reintentar</button>
          <button type="button" className="button-secondary" onClick={() => setLocalRequested(true)}>Usar lista de esta pestaña</button>
        </div>
      </div> : null}
      {opened && (local || sharedSnapshot) ? <>
        <p className="order-prep-help">{local ? storageUnavailable
          ? 'No pudimos guardar las marcas de esta pestaña. Se pierden al salir de esta vista.'
          : 'Las marcas quedan en esta pestaña y no se comparten con otros equipos.'
          : 'Las marcas se comparten con los operadores del comercio.'}</p>
        {notice && !local ? <p role="alert" className="order-prep-help">{notice}</p> : null}
        {shortages > 0 ? <p className="order-prep-help rounded-lg bg-amber-50 p-3 text-amber-950">Revisá los faltantes con el cliente antes de confirmar la entrega. <a className="font-semibold underline" href="#cliente-entrega">Ir a Cliente y entrega</a></p> : null}
        <div className="order-prep-toolbar">
          <p role="status">{prepared} de {items.length} líneas preparadas · {shortages} con faltantes</p>
          <div className="order-prep-actions">
            {!local || localRequested ? <button type="button" className="button-secondary" disabled={saving || shared.isFetching} onClick={() => void refresh()}>
              <RefreshCw aria-hidden="true" /> {local ? 'Volver a la lista compartida' : 'Actualizar lista'}
            </button> : null}
            <button type="button" className="button-secondary" disabled={!items.length || saving || (!local && refreshRequired)} onClick={() => window.print()}>
              <Printer aria-hidden="true" /> Imprimir lista
            </button>
          </div>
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
