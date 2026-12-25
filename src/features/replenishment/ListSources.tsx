import { Archive, ChevronRight, PackageSearch, ReceiptText } from 'lucide-react'
import { useEffect, useState } from 'react'
import { formatMoney } from '../../lib/money'
import type { PublicProduct } from '../../types/domain'
import type { AccountRequest, Habit, OrderSummary } from '../account/api'
import { groupHabitRows } from '../account/habit-items'
import { validateCartLine } from '../cart/cartValidation'
import { repeatLine } from '../checkout/repeat-order'
import { fetchPublicProductsByIds } from '../public-menu/api'
import { combineItems, listItemKey, MAX_LIST_ITEMS, type ListItem } from './items'
import { LoadError, ProductIdentity } from './ListControls'

type Source = Habit | OrderSummary
type SourceKind = 'orders' | 'habits'
type SourcePage = { orders: OrderSummary[]; habits: Habit[]; hasMore: boolean }

export function useListSources(request: AccountRequest, enabled: boolean) {
  const [page, setPage] = useState({ offset: 0 })
  const [data, setData] = useState<SourcePage>({ orders: [], habits: [], hasMore: false })
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  useEffect(() => {
    if (!enabled) return
    let active = true
    setLoading(true)
    setError('')
    void request({ action: 'history', offset: page.offset }).then(next => {
      if (!active) return
      setData(previous => {
        const earlier = previous.orders.slice(0, page.offset)
        const seen = new Set(earlier.map(order => order.actionId))
        return { ...next, orders: [...earlier, ...next.orders.filter(order => !seen.has(order.actionId))] }
      })
    }).catch(() => {
      if (active) setError('No pudimos cargar tus pedidos y habituales.')
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [enabled, request, page])

  return {
    ...data, loading, error,
    more: () => setPage({ offset: data.orders.length }),
    retry: () => setPage({ ...page }),
  }
}

type Sources = ReturnType<typeof useListSources>

export function SourceButtons({ sources, choose, compact = false }: {
  sources: Sources
  choose: (source: SourceKind | 'catalog') => void
  compact?: boolean
}) {
  return <div className={`repl-sources${compact ? ' is-compact' : ''}`}>
    {sources.orders.length > 0 && <button type="button" onClick={() => choose('orders')}>
      <ReceiptText size={20} aria-hidden /><span>Usar un pedido anterior{!compact && <small>Elegí productos de un pedido de esta tienda.</small>}</span>
      <ChevronRight size={18} aria-hidden />
    </button>}
    <button type="button" onClick={() => choose('catalog')}>
      <PackageSearch size={20} aria-hidden /><span>Buscar productos{!compact && <small>Escribí el nombre o código.</small>}</span>
      <ChevronRight size={18} aria-hidden />
    </button>
    {sources.habits.length > 0 && <button type="button" onClick={() => choose('habits')}>
      <Archive size={20} aria-hidden /><span>Traer un habitual{!compact && <small>Elegí qué productos querés guardar.</small>}</span>
      <ChevronRight size={18} aria-hidden />
    </button>}
    {sources.error && <LoadError error={sources.error} retry={sources.retry} busy={sources.loading} />}
  </div>
}

type ImportItem = { item: ListItem; product: PublicProduct }
type PickerProps = {
  sources: Sources
  kind: SourceKind
  slug: string
  current: ListItem[]
  now: Date
  add: (items: ImportItem[]) => void
}

function SourceProducts({ source, slug, current, now, add }: Omit<PickerProps, 'sources' | 'kind'> & { source: Source }) {
  const [selection, setSelection] = useState<Set<string>>(new Set())
  const [products, setProducts] = useState<PublicProduct[]>()
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    let active = true
    setError('')
    const ids = [...new Set(source.items.flatMap(item => item.productId ? [item.productId] : []))]
    void fetchPublicProductsByIds(slug, ids, 'store').then(result => {
      if (active) setProducts(result.products)
    }).catch(() => {
      if (active) setError('No pudimos verificar los productos del catálogo.')
    })
    return () => { active = false }
  }, [source, slug, retry])

  if (error) return <LoadError busy={false} error={error} retry={() => setRetry(retry + 1)} />
  if (!products) return <p role="status">Verificando productos…</p>

  const productsById = new Map(products.map(product => [product.id, product]))
  const seen = new Set(current.map(listItemKey))
  const rows = groupHabitRows(source.items).map(entry => {
    const item = { productId: entry.productId ?? '', quantity: entry.quantity, optionIds: entry.optionIds.filter(id => id !== null) }
    const key = listItemKey(item)
    const product = productsById.get(item.productId)
    const line = product && repeatLine(entry, product, now)
    const issue = !line || !product ? 'Fuera del catálogo'
      : line.selectedOptions.length !== entry.optionIds.length || validateCartLine(line, product).some(problem => problem.code !== 'product_unavailable')
        ? 'Cambiaron las opciones. Buscalo en el catálogo.'
        : seen.has(key) ? 'Ya incluido' : null
    if (!issue) seen.add(key)
    return { item, key, product, issue, line, name: line?.productName ?? entry.name }
  })
  const available = rows.filter(row => !row.issue)
  const incoming = available.flatMap(({ item, product, key }) => selection.has(key) && product ? [{ item, product }] : [])
  const count = combineItems(current, incoming.map(({ item }) => item)).length
  return <div className="repl-source-picker">
    <div className="repl-between">
      <h3>Elegí los productos</h3>
      {available.length > 1 && <button type="button" className="repl-link"
        onClick={() => setSelection(new Set(selection.size === available.length ? [] : available.map(row => row.key)))}>
        {selection.size === available.length ? 'Desmarcar todos' : 'Marcar todos'}</button>}
    </div>
    <ul>{rows.map(({ key, item, product, line, issue, name }, index) => <li key={index}>
      <label className="repl-choice">
        <span className="repl-check"><input type="checkbox" disabled={!!issue} checked={!issue && selection.has(key)}
          onChange={event => {
            const next = new Set(selection)
            if (event.target.checked) next.add(key)
            else next.delete(key)
            setSelection(next)
          }} /></span>
        <ProductIdentity name={`${item.quantity} × ${name}`} product={product} options={line?.selectedOptions.map(option => option.name) ?? []}>
          {issue ? <small>{issue}</small> : !product?.available && <small className="repl-warning">Sin disponibilidad hoy</small>}
        </ProductIdentity>
      </label>
    </li>)}</ul>
    {count > MAX_LIST_ITEMS && <p role="alert">La lista admite {MAX_LIST_ITEMS} productos. Desmarcá {count - MAX_LIST_ITEMS} para continuar.</p>}
    {available.length > 0 && <button type="button" className="repl-primary" disabled={!incoming.length || count > MAX_LIST_ITEMS}
      onClick={() => add(incoming)}>Agregar a la lista ({incoming.length})</button>}
  </div>
}

export function HistoryPicker({ sources, kind, ...props }: PickerProps) {
  const [selected, setSelected] = useState<Source>()
  const options = kind === 'orders' ? sources.orders : sources.habits
  return <section>
    {selected ? <>
      <button type="button" className="repl-link" onClick={() => setSelected(undefined)}>
        {kind === 'orders' ? 'Elegir otro pedido' : 'Elegir otro habitual'}
      </button>
      <SourceProducts {...props} source={selected} />
    </> : <>
      <h2>{kind === 'orders' ? 'Elegí un pedido' : 'Elegí un habitual'}</h2>
      <ul>{options.map(source => <li key={'actionId' in source ? source.actionId : source.id}>
        <button type="button" className="repl-result" onClick={() => setSelected(source)}>
          <span>{'displayNumber' in source ? <>
            <strong>{source.displayNumber}</strong>
            <small>{new Date(source.createdAt).toLocaleDateString(source.locale)} · {formatMoney(source.totalCents, source.currencyCode, source.locale)}</small>
          </> : <strong>{source.name}</strong>}
            <small>{source.items.slice(0, 2).map(item => item.name).join(' · ')}{source.items.length > 2 && '…'}</small>
          </span>
          <ChevronRight size={18} aria-hidden />
        </button>
      </li>)}</ul>
      {sources.loading && <p role="status">Cargando…</p>}
      {sources.error ? <LoadError error={sources.error} busy={sources.loading} retry={sources.retry} />
        : kind === 'orders' && sources.hasMore && <button type="button" className="repl-link" disabled={sources.loading} onClick={sources.more}>
          Ver más pedidos
        </button>}
    </>}
  </section>
}
