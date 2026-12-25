import { useQuery } from '@tanstack/react-query'
import { Minus, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { formatMoney, currentProductPrice } from '../../lib/money'
import type { CartLine, PublicProduct } from '../../types/domain'
import { validateCartLine } from '../cart/cartValidation'
import { describeOrderLimits, exceedsOrderLimits, orderLimitsFor } from '../cart/cartOrderLimits'
import { repeatLine } from '../checkout/repeat-order'
import { fetchPublicCatalogGroup, fetchPublicProductsByIds } from '../public-menu/api'
import { ProductDialog } from '../public-menu/ProductDialog'
import { usePublicStoreCatalog } from '../public-menu/usePublicCatalog'
import { StoreQuantityInput } from '../store/StoreQuantityInput'
import type { AccountRequest, Habit } from './api'
import { AccountError } from './client'
import { groupHabitRows, habitItems, setHabitLine, type HabitRow } from './habit-items'

export type HabitDraft = { habit?: Habit; items: HabitRow[] }
type Selection = { product: PublicProduct; variants: PublicProduct[]; editing?: { index: number; line: CartLine } }

export function HabitEditor({ draft, slug, request, close, reload }: {
  draft: HabitDraft
  slug: string
  request: AccountRequest
  close: (message?: string) => void
  reload: () => void
}) {
  const { habit } = draft
  // A lost response must not turn a retry into a second saved list.
  const [identity] = useState(() => habit ? { id: habit.id, version: habit.version } : { createKey: crypto.randomUUID() })
  const [name, setName] = useState(habit?.name ?? '')
  const [rows, setRows] = useState(() => groupHabitRows(draft.items))
  const [selection, setSelection] = useState<Selection>()
  const [finding, setFinding] = useState(false)
  const [search, setSearch] = useState('')
  const [term, setTerm] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const timer = setTimeout(() => setTerm(search.trim()), 250)
    return () => clearTimeout(timer)
  }, [search])
  const catalog = usePublicStoreCatalog(slug, 'all', '', term, 12)
  const restaurant = catalog.meta.data?.restaurant
  const limits = orderLimitsFor(restaurant?.maxOrderUnits)
  const { maxUnits } = limits
  const now = new Date(catalog.serverNow ?? 0)
  const ids = [...new Set(rows.flatMap(item => item.productId ? [item.productId] : []))].sort()
  const products = useQuery({
    queryKey: ['public-catalog', 'habit-products', slug, ids, catalog.meta.data?.revision],
    queryFn: () => fetchPublicProductsByIds(slug, ids, 'store'),
    enabled: !!restaurant && ids.length > 0,
    retry: 1,
    gcTime: 0,
  })
  const productsById = new Map(products.data?.products.map(product => [product.id, product]))
  const total = rows.reduce((sum, row) => sum + row.quantity, 0)
  const exceeds = exceedsOrderLimits(limits, rows.length, total)
  const unavailable = catalog.meta.isError || products.isError
  const updating = search.trim() !== term || catalog.isShowingPreviousResults || catalog.isLoading

  async function edit(product: PublicProduct, index: number, line: CartLine) {
    setBusy(true)
    setError('')
    try {
      const variants = product.family
        ? (await fetchPublicCatalogGroup(slug, product.family.id, 'store')).group.variants
        : [product]
      setSelection({ product, variants, editing: { index, line } })
    } catch {
      setError('No pudimos consultar las variantes. Volvé a intentarlo.')
    } finally {
      setBusy(false)
    }
  }

  function add(line: CartLine) {
    try {
      const next = setHabitLine(rows, line, selection?.editing?.index, limits)
      setRows(next)
      setError('')
      setFinding(false)
      setSearch('')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Revisá las cantidades.')
    }
    setSelection(undefined)
  }

  async function persist() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (deleting && habit) {
        await request({ action: 'deleteHabit', id: habit.id, version: habit.version })
        close('Se eliminó el habitual.')
      } else {
        await request({ action: 'saveHabit', ...identity, name: name.trim(), items: habitItems(rows, limits) })
        close('Guardamos tu habitual.')
      }
    } catch (reason) {
      if (reason instanceof AccountError && reason.code === 'ORDER_CAPACITY_EXCEEDED') void catalog.meta.refetch()
      // Keep the draft visible, but fetch the latest list before reopening it.
      if (reason instanceof AccountError && (reason.code === 'STORE_HABIT_CONFLICT' || reason.code === 'STORE_HABIT_UNAVAILABLE')) {
        reload()
      }
      setError(reason instanceof Error ? reason.message : 'No pudimos guardar los cambios. Volvé a intentarlo.')
    } finally {
      setBusy(false)
    }
  }

  if (deleting && habit) return <section className="history-panel">
    <h2>¿Eliminar «{habit.name}»?</h2>
    <p>Tu historial de pedidos y tu carrito se conservan.</p>
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="history-actions">
      <button type="button" className="button-primary" disabled={busy} onClick={() => void persist()}>Sí, eliminar</button>
      <button type="button" className="button-secondary" disabled={busy} onClick={() => { setDeleting(false); setError('') }}>Cancelar</button>
    </div>
  </section>

  return <section className="history-panel" aria-label="Editar habitual">
    <h2>{habit ? 'Editar habitual' : 'Nuevo habitual'}</h2>
    <p>Guardá productos y cantidades sin modificar tu carrito. Revisaremos los precios y la disponibilidad cuando vuelvas a pedir.</p>
    <label className="field"><span>Nombre del habitual</span>
      <input type="text" value={name} maxLength={80} placeholder="Por ejemplo, Compra semanal" disabled={busy} onChange={event => setName(event.target.value)} />
    </label>
    {unavailable && <p className="history-warning" role="alert">No pudimos actualizar el catálogo.
      <button className="history-link" type="button" onClick={() => { void catalog.meta.refetch(); void products.refetch() }}>Reintentar</button>
    </p>}
    <ul>{rows.map((item, index) => {
      const product = item.productId ? productsById.get(item.productId) : undefined
      const line = product && repeatLine(item, product, now)
      const missing = !item.productId || (!product && !!products.data)
      const changedOptions = line && (line.selectedOptions.length !== item.optionIds.length ||
        validateCartLine(line, product).some(issue => issue.code !== 'product_unavailable'))
      const label = line?.productName ?? item.name
      const setQuantity = (quantity: number) => {
        setRows(current => current.map((row, i) => i === index ? { ...row, quantity } : row))
        setError('')
      }
      return <li className="history-item" key={`${index}-${item.productId}-${item.optionIds.join()}`}>
        <strong>{label}</strong>
        {line && line.selectedOptions.length > 0 && <p>{line.selectedOptions.map(option => option.name).join(' · ')}</p>}
        {missing && <p>Producto fuera del catálogo. {habit && item.productId ? 'Podés conservarlo o quitarlo.' : 'Quitalo para poder guardar.'}</p>}
        {changedOptions && <p>Cambiaron las opciones. Revisalas antes de guardar.</p>}
        {product && !product.available && <p>Sin disponibilidad hoy. Podés conservarlo en tu lista.</p>}
        <div className="history-split">
          {missing || busy ? <span>{item.quantity} unidades</span> : <div className="history-stepper">
            <button type="button" aria-label={`Restar ${label}`} disabled={item.quantity <= 1} onClick={() => setQuantity(item.quantity - 1)}><Minus size={16} aria-hidden /></button>
            <StoreQuantityInput quantity={item.quantity} max={maxUnits} label={`Cantidad de ${label}`} onQuantityChange={setQuantity} />
            <button type="button" aria-label={`Sumar ${label}`} disabled={item.quantity >= maxUnits} onClick={() => setQuantity(item.quantity + 1)}><Plus size={16} aria-hidden /></button>
          </div>}
          <div className="history-actions">
            {line && product && (product.family || product.optionGroups.length > 0 || changedOptions) &&
              <button type="button" className="history-link" disabled={busy} onClick={() => void edit(product, index, line)}>Opciones</button>}
            <button type="button" className="history-link" aria-label={`Quitar ${label}`} disabled={busy}
              onClick={() => { setRows(current => current.filter((_, i) => i !== index)); setError('') }}>
              <Trash2 size={16} aria-hidden />Quitar
            </button>
          </div>
        </div>
      </li>
    })}</ul>
    <div className="history-split">
      <span>{total} de {maxUnits} {maxUnits === 1 ? 'unidad' : 'unidades'}</span>
      <button className="history-link" type="button" disabled={busy} aria-expanded={finding} onClick={() => setFinding(!finding)}>
        {finding ? 'Cerrar búsqueda' : <><Plus size={16} aria-hidden />Agregar productos</>}
      </button>
    </div>
    {finding && <div className="history-catalog">
      <label className="field"><span>Buscar en la tienda</span>
        <input type="search" value={search} maxLength={120} placeholder="Nombre o código" onChange={event => setSearch(event.target.value)} />
      </label>
      {catalog.pages.isError || catalog.refreshError ? <p role="alert">No pudimos cargar los productos.
        <button type="button" className="history-link" onClick={() => void catalog.pages.refetch()}>Reintentar</button></p>
        : updating ? <p role="status">Buscando productos…</p>
        : !catalog.groups.length ? <p>No encontramos productos para esa búsqueda.</p>
        : <ul>{catalog.groups.map(group => {
          const product = group.variants.find(variant => variant.available) ?? group.variants[0]
          if (!product || !restaurant) return null
          return <li key={group.id}>
            <button type="button" className="history-result" disabled={busy}
              onClick={() => setSelection({ product, variants: group.variants })}>
              <span>
                <strong>{group.family?.name ?? product.name}</strong>
                <small>{group.family ? 'Elegir variante' : formatMoney(currentProductPrice(product, now), restaurant.currencyCode, restaurant.locale)}
                  {!product.available && ' · Sin disponibilidad hoy'}</small>
              </span>
              <Plus size={18} aria-hidden />
            </button>
          </li>
        })}</ul>}
      {catalog.pages.hasNextPage && <button type="button" className="history-link" disabled={catalog.pages.isFetchingNextPage}
        onClick={() => void catalog.pages.fetchNextPage()}>Ver más productos</button>}
    </div>}
    {selection && restaurant && <ProductDialog product={selection.product} variants={selection.variants} restaurant={restaurant}
      forHabitual maxQuantity={maxUnits} now={now} {...(selection.editing && { initialLine: selection.editing.line })}
      onAdd={add} onClose={() => setSelection(undefined)} />}
    {exceeds && <p className="history-warning" role="status">{describeOrderLimits(limits)}</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="history-actions">
      <button type="button" className="button-primary" disabled={busy || !restaurant || exceeds || !name.trim() || !rows.length}
        onClick={() => void persist()}>Guardar habitual</button>
      <button type="button" className="button-secondary" disabled={busy} onClick={() => close()}>Cancelar</button>
      {habit && <button type="button" className="history-link history-remove" disabled={busy}
        onClick={() => { setDeleting(true); setError('') }}>Eliminar habitual</button>}
    </div>
  </section>
}
