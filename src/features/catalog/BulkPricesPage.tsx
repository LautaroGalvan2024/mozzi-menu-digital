import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { z } from 'zod'
import { AdminLoading, InlineFeedback } from '../../components/AdminFeedback'
import { ErrorPanel } from '../../components/Feedback'
import { PageHeader } from '../../components/PageHeader'
import { invalidateCatalogQueries } from '../../lib/catalog-cache'
import { useAuth } from '../auth/AuthProvider'
import { localDateTime } from '../campaigns/campaigns'
import { useRestaurantScope } from '../restaurants/RestaurantScope'
import { useRestaurant, type RestaurantRow } from '../restaurants/useRestaurant'
import { applyChange, attemptSchema, changeLabels, getReceipt, makePriceAction, pageSize, previewChange, priceTargets, type ChangeKind, type PriceAction, type PriceAttempt, type PricePreview, type PriceReceipt, type PriceTarget } from './bulk-prices-api'
import { BulkPriceReview, describeChange } from './BulkPriceReview'
import { PricePagination, PriceProductSelection, type ProductFilters } from './PriceProductSelection'
import './bulk-prices.css'

const productsPath = '/admin/catalogo/productos'
type Step = 'select' | 'change' | 'review' | 'receipt'
const headings: Record<Step, string> = {
  select: 'Elegí los productos', change: 'Elegí el cambio', review: 'Revisá los precios', receipt: 'Resultado del envío',
}
function message(error: unknown) { return error instanceof Error ? error.message : 'No se pudo completar la consulta.' }
function readLocal(key: string) {
  try { return localStorage.getItem(key) }
  catch { return null }
}

export function BulkPricesPage() {
  const { selected } = useRestaurantScope()
  const restaurant = useRestaurant(selected?.id)
  const { user } = useAuth()
  if (restaurant.isError) return <ErrorPanel>{restaurant.error.message}</ErrorPanel>
  if (!restaurant.data || !user) return <AdminLoading label="Cargando catálogo…" />
  return <BulkPriceEditor key={restaurant.data.id + user.id} restaurant={restaurant.data} userId={user.id} />
}

function BulkPriceEditor({ restaurant, userId }: { restaurant: RestaurantRow; userId: string }) {
  const [params, setParams] = useSearchParams()
  const client = useQueryClient()
  const storageKey = `mozzi:bulk-prices:${userId}:${restaurant.id}`
  const [initialId] = useState(() => {
    const saved = z.uuid().safeParse(params.get('operacion') ?? readLocal(storageKey))
    return saved.success ? saved.data : null
  })
  const [step, setStep] = useState<Step>(initialId ? 'receipt' : 'select')
  const [filters, setFilters] = useState<ProductFilters>({ search: params.get('buscar') ?? '', category: '', promotion: '' })
  const [selection, setSelection] = useState(new Set<string>())
  const [scope, setScope] = useState('')
  const [kind, setKind] = useState<ChangeKind | ''>('')
  const [target, setTarget] = useState<PriceTarget | ''>('')
  const [packSize, setPackSize] = useState('')
  const [input, setInput] = useState('')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [action, setAction] = useState<PriceAction | null>(null)
  const [preview, setPreview] = useState<PricePreview | null>(null)
  const [operationId, setOperationId] = useState(initialId)
  const [attempt, setAttempt] = useState<PriceAttempt | null>(() => {
    if (!initialId) return null
    try {
      const parsed = attemptSchema.safeParse(JSON.parse(readLocal(`${storageKey}:${initialId}`) ?? 'null'))
      return parsed.success && parsed.data.operationId === initialId ? parsed.data : null
    } catch { return null }
  })
  const [receipt, setReceipt] = useState<PriceReceipt | null>(null)
  const [checkedMissing, setCheckedMissing] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [conflictPage, setConflictPage] = useState(0)
  const [excluded, setExcluded] = useState(0)
  const lock = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const initialStep = useRef(true)

  useEffect(() => {
    if (initialStep.current) { initialStep.current = false; return }
    heading.current?.focus()
  }, [step])

  useEffect(() => {
    if (!initialId) return
    let active = true
    setBusy('Consultando el resultado…')
    getReceipt(restaurant.id, initialId).then(result => {
      if (!active) return
      setReceipt(result)
      setCheckedMissing(result === null)
      if (result?.status === 'applied') void invalidateCatalogQueries(client, restaurant.id)
    }).catch((cause: unknown) => { if (active) setError(message(cause)) })
      .finally(() => { if (active) setBusy('') })
    return () => { active = false }
  }, [client, initialId, restaurant.id])

  function go(next: Step) { setError(''); setStep(next) }
  async function review(ids: string[], nextAction: PriceAction) {
    if (lock.current) return
    lock.current = true
    setBusy('Calculando la vista previa…')
    setError('')
    try {
      const result = await previewChange(restaurant.id, ids, nextAction)
      setPreview(result)
      setAction(nextAction)
      setSelection(new Set(ids))
      go('review')
      return true
    } catch (cause) { setError(message(cause)); return false }
    finally { lock.current = false; setBusy('') }
  }
  function reviewForm() {
    if (!kind || !target) { setError('Elegí el tipo de precio y el cambio.'); return }
    try { void review([...selection], makePriceAction(kind, input, start, end, restaurant.timezone, target, packSize)) }
    catch (cause) { setError(message(cause)) }
  }
  async function send(payload: PriceAttempt) {
    if (lock.current) return
    lock.current = true
    setBusy('Guardando los cambios…')
    setError('')
    try {
      // Keep the exact approved request before the network call, including on a browser reload.
      try {
        localStorage.setItem(`${storageKey}:${payload.operationId}`, JSON.stringify(payload))
        localStorage.setItem(storageKey, payload.operationId)
      } catch { setError('Tu navegador no pudo conservar el comprobante. Habilitá almacenamiento o liberá espacio antes de aplicar.'); return }
      setOperationId(payload.operationId)
      setAttempt(payload)
      setReceipt(null)
      setConflictPage(0)
      setCheckedMissing(false)
      setParams({ operacion: payload.operationId }, { replace: true })
      go('receipt')
      const result = await applyChange(restaurant.id, payload)
      setReceipt(result)
      if (result.status === 'applied') void invalidateCatalogQueries(client, restaurant.id)
    } catch (cause) {
      setError(message(cause))
    } finally { lock.current = false; setBusy('') }
  }
  async function check() {
    if (!operationId || lock.current) return
    lock.current = true
    setError('')
    setBusy('Consultando el resultado…')
    setCheckedMissing(false)
    try {
      const result = await getReceipt(restaurant.id, operationId)
      setReceipt(result)
      setCheckedMissing(result === null)
      if (result?.status === 'applied') void invalidateCatalogQueries(client, restaurant.id)
    } catch (cause) { setError(message(cause)) }
    finally { lock.current = false; setBusy('') }
  }
  function freshSelection() {
    if (operationId) {
      try {
        if (readLocal(storageKey) === operationId) localStorage.removeItem(storageKey)
        localStorage.removeItem(`${storageKey}:${operationId}`)
      } catch { /* An operation link still resolves to its durable server receipt. */ }
    }
    setParams({}, { replace: true })
    setSelection(new Set()); setPreview(null); setAction(null); setAttempt(null); setOperationId(null)
    setReceipt(null); setCheckedMissing(false); setExcluded(0); setKind(''); setInput(''); setStart(''); setEnd('')
    setTarget(''); setPackSize('')
    go('select')
  }
  function editConflict(payload: PriceAttempt) {
    const saved = payload.action
    setScope(payload.scope); setKind(saved.kind); setSelection(new Set(payload.ids))
    setTarget(saved.target ?? (saved.kind.startsWith('promo_') ? 'promo' : 'base'))
    setPackSize(saved.quantity ? String(saved.quantity) : '')
    setInput(saved.value === undefined ? '' : String(saved.kind.endsWith('_percent') ? saved.value : saved.value / 100))
    setStart(localDateTime(saved.startsAt ?? null, restaurant.timezone)); setEnd(localDateTime(saved.endsAt ?? null, restaurant.timezone))
    go('change')
  }
  const stepNumber = step === 'select' ? 1 : step === 'change' ? 2 : 3
  const label = busy || undefined
  return <div className="bulk-prices">
    <PageHeader eyebrow="Catálogo" title="Actualizar precios" actions={<Link className="button-secondary" to={productsPath}>Volver a productos</Link>} />
    <section className="bulk-price-panel">
      <header className="bulk-price-heading">
        {step !== 'receipt' && <p>Paso {stepNumber} de 3</p>}
        <h2 ref={heading} tabIndex={-1}>{headings[step]}</h2>
        {step === 'select' && <p>Buscá los artículos y marcá los que querés actualizar.</p>}
        {(step === 'change' || step === 'review') && <p>{scope}{excluded > 0 && ` · ${excluded} ${excluded === 1 ? 'excluido' : 'excluidos'} en la revisión`}</p>}
      </header>
      {error && <InlineFeedback tone="error">{error}</InlineFeedback>}
      {step === 'select' && <PriceProductSelection restaurant={restaurant} filters={filters} setFilters={setFilters} selection={selection} setSelection={setSelection} onNext={value => { setScope(value); setExcluded(0); go('change') }} />}
      {step === 'change' && <>
        <div className="bulk-price-form">
          <label className="field"><span>¿Qué precio querés modificar?</span><select disabled={!!busy} value={target} onChange={e => {
            setTarget(e.target.value as PriceTarget | ''); setKind(''); setPackSize(''); setInput(''); setError('')
          }}>
            <option value="">Elegí un tipo de precio</option>
            {Object.entries(priceTargets).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
          </select></label>
          {target === 'bundle' && <label className="field"><span>Unidades por pack</span><select disabled={!!busy} value={packSize} onChange={e => setPackSize(e.target.value)}>
            <option value="">Elegí el tamaño del pack</option>{Array.from({ length: 19 }, (_, i) => i + 2).map(n => <option key={n} value={n}>{n} unidades</option>)}
          </select></label>}
          {target && <label className="field"><span>Tipo de cambio</span><select disabled={!!busy} value={kind} onChange={e => { setKind(e.target.value as ChangeKind | ''); setInput(''); setError('') }}>
            <option value="">Elegí una acción</option>
            {Object.entries(changeLabels).filter(([key]) => key.startsWith(target === 'promo' ? 'promo_' : 'base_')).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
          </select></label>}
          {kind && kind !== 'promo_clear' && kind !== 'promo_dates' && <label className="field"><span>{kind.endsWith('_percent') ? 'Porcentaje (%)' : `Importe (${restaurant.currency_code})`}</span>
            <input inputMode="decimal" disabled={!!busy} value={input} onChange={e => { setInput(e.target.value); setError('') }} placeholder={kind.endsWith('_percent') ? 'Ej. 10' : 'Ej. 1.250,50'} /></label>}
          {target === 'base' && <p>Se modifica el precio habitual de cada unidad. Las ofertas conservan su importe y sus fechas.</p>}
          {target === 'threshold' && <p>Se usa el precio por unidad que ya tiene cada producto para compras desde su mínimo mayorista. Podés revisar el mínimo de cada uno en el próximo paso.</p>}
          {target === 'bundle' && <p>Se calcula el cambio sobre el importe total del pack elegido. La vista previa indica qué productos tienen un pack activo de ese tamaño.</p>}
          {kind === 'promo_set' && <p>Se reemplaza el precio promocional y se conservan las fechas de cada oferta. Sin fechas, la oferta rige de inmediato.</p>}
          {kind === 'promo_discount_percent' && <p>El descuento se calcula una vez sobre el precio habitual. El resultado reemplaza el precio promocional y conserva su vigencia.</p>}
          {kind === 'promo_clear' && <p>Se quitan el precio promocional y sus fechas. Vuelve a regir el precio habitual por unidad.</p>}
          {kind === 'promo_dates' && <>
            <p>Se reemplazan ambas fechas de los productos con precio promocional. Dejá un límite vacío para que la oferta no tenga ese límite. Horario de {restaurant.timezone}.</p>
            <div className="bulk-price-dates">
              <label className="field"><span>Inicio de la oferta</span><input type="datetime-local" value={start} disabled={!!busy} onChange={e => setStart(e.target.value)} /></label>
              <label className="field"><span>Fin de la oferta</span><input type="datetime-local" value={end} disabled={!!busy} onChange={e => setEnd(e.target.value)} /></label>
            </div>
            <div className="bulk-price-group-actions"><button type="button" disabled={!!busy} className="button-secondary" onClick={() => { setStart(''); setEnd('') }}>Activar sin vencimiento</button>
              <button type="button" disabled={!!busy} className="button-secondary" onClick={() => { setStart(''); setEnd(localDateTime(new Date().toISOString(), restaurant.timezone)) }}>Finalizar ahora</button></div>
          </>}
        </div>
        <div className="bulk-price-footer"><button className="button-secondary" type="button" disabled={!!busy} onClick={() => go('select')}>Volver a los productos elegidos</button>
          <button className="button-primary" type="button" disabled={!!busy || !kind || (target === 'bundle' && !packSize)} onClick={reviewForm}>{label ?? 'Ver vista previa'}</button></div>
      </>}
      {step === 'review' && preview && action && <>
        <h3>{describeChange(action, restaurant)}</h3>
        <BulkPriceReview key={preview.token} preview={preview} restaurant={restaurant} action={action} />
        <div className="bulk-price-footer">
          <button className="button-secondary" type="button" disabled={!!busy} onClick={() => go('change')}>Corregir el cambio</button>
          {preview.invalid && preview.invalid < preview.items.length ? <button className="button-secondary" type="button" disabled={!!busy} onClick={async () => {
            if (await review(preview.items.filter(row => !row.error).map(row => row.id), action)) setExcluded(n => n + preview.invalid)
          }}>Excluir {preview.invalid} y volver a revisar</button> : null}
          <button className="button-primary" type="button" disabled={!!busy || preview.invalid > 0 || !preview.changed} onClick={() => void send({ operationId: crypto.randomUUID(), ids: [...selection], action, token: preview.token, scope })}>
            {label ?? `Aplicar cambios a ${preview.changed} ${preview.changed === 1 ? 'producto' : 'productos'}`}
          </button>
        </div>
      </>}
      {step === 'receipt' && <>
        {busy && <p role="status">{busy}</p>}
        {receipt?.status === 'applied' && <InlineFeedback tone="success"><strong>Cambios guardados.</strong> {receipt.updated} {receipt.updated === 1 ? 'actualizado' : 'actualizados'} · {receipt.unchanged} sin cambios · 0 con error.</InlineFeedback>}
        {receipt?.status === 'conflict' && <>
          <InlineFeedback tone="warning"><strong>Se canceló el cambio completo.</strong> 0 actualizados. Encontramos diferencias después de tu revisión.</InlineFeedback>
          <ul className="bulk-price-conflicts">{receipt.conflicts.slice(conflictPage * pageSize, (conflictPage + 1) * pageSize).map(row => <li key={row.id}><strong>{row.name}</strong> · {row.reason}</li>)}</ul>
          <PricePagination page={conflictPage} total={receipt.conflicts.length} onPage={setConflictPage} label="Páginas de conflictos" />
          {attempt && <button className="button-primary" type="button" disabled={!!busy} onClick={() => editConflict(attempt)}>Revisar los valores actuales</button>}
        </>}
        {!receipt && !busy && <>
          <p role="status">{checkedMissing ? 'El servidor todavía no registra un resultado para este envío.' : 'Consultá el resultado para saber si el cambio quedó guardado.'}</p>
          <div className="bulk-price-group-actions"><button type="button" className="button-secondary" onClick={() => void check()}>Consultar resultado</button>
            {checkedMissing && attempt && <button type="button" className="button-primary" onClick={() => void send(attempt)}>Reenviar la misma operación</button>}</div>
        </>}
        {operationId && <p className="bulk-price-reference">Comprobante <code>{operationId}</code></p>}
        {(receipt || (checkedMissing && !attempt)) && <div className="bulk-price-footer"><Link className="button-secondary" to={productsPath}>Ver productos</Link>
          <button type="button" className="button-secondary" onClick={freshSelection}>Iniciar otra actualización</button></div>}
      </>}
    </section>
  </div>
}
