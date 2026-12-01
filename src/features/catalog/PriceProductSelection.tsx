import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { z } from 'zod'
import { formatMoney } from '../../lib/money'
import { queryKeys } from '../../lib/queryKeys'
import { supabase } from '../../lib/supabase/client'
import { useDebouncedValue } from '../../lib/useDebouncedValue'
import type { RestaurantRow } from '../restaurants/useRestaurant'
import { pageSize, selectionLimit } from './bulk-prices-api'
import { safeProductSearch } from './product-search'

export type ProductFilters = { search: string; category: string; promotion: string }
const fields = 'id,code,name,base_price_cents,promotional_price_cents'
const rowSchema = z.object({
  id: z.uuid(), name: z.string(), code: z.string(), base_price_cents: z.coerce.number().int(),
  promotional_price_cents: z.coerce.number().int().nullable(),
})

function findProducts(restaurantId: string, filters: ProductFilters, idsOnly = false) {
  let query = supabase.from('products').select(idsOnly ? 'id' : fields, idsOnly ? {} : { count: 'exact' })
    .eq('restaurant_id', restaurantId).is('deleted_at', null)
  const term = safeProductSearch(filters.search)
  if (term) query = query.or(`name.ilike.%${term}%,code.ilike.%${term}%,description.ilike.%${term}%`)
  if (filters.category) query = query.eq('category_id', filters.category)
  if (filters.promotion === 'with') query = query.not('promotional_price_cents', 'is', null)
  if (filters.promotion === 'without') query = query.is('promotional_price_cents', null)
  return query
}

export function PricePagination({ page, total, onPage, label }: {
  page: number; total: number; onPage: (page: number) => void; label: string
}) {
  const pages = Math.ceil(total / pageSize)
  if (pages <= 1) return null
  return <nav aria-label={label} className="bulk-price-pagination">
    <span>Página {page + 1} de {pages}</span>
    <button type="button" className="button-secondary" disabled={page === 0} onClick={() => onPage(page - 1)}>Anterior</button>
    <button type="button" className="button-secondary" disabled={page + 1 >= pages} onClick={() => onPage(page + 1)}>Siguiente</button>
  </nav>
}

export function PriceProductSelection({ restaurant, filters, setFilters, selection, setSelection, onNext }: {
  restaurant: RestaurantRow; filters: ProductFilters; setFilters: (next: ProductFilters) => void;
  selection: Set<string>; setSelection: (next: Set<string>) => void; onNext: (scope: string) => void
}) {
  const [page, setPage] = useState(0)
  const [readingAll, setReadingAll] = useState(false)
  const [selectionError, setSelectionError] = useState('')
  const [resetNotice, setResetNotice] = useState(false)
  const search = useDebouncedValue(filters.search, 250)
  const categories = useQuery({
    queryKey: [...queryKeys.categories(restaurant.id), 'bulk-price-filter'],
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.from('categories').select('id,name')
        .eq('restaurant_id', restaurant.id).is('deleted_at', null).order('name').abortSignal(signal)
      if (error) throw new Error('No se pudieron cargar las categorías.')
      return z.array(z.object({ id: z.uuid(), name: z.string() })).parse(data)
    },
  })
  const list = useQuery({
    queryKey: [...queryKeys.products(restaurant.id), 'bulk-price-selection', search, filters.category, filters.promotion, page],
    queryFn: async ({ signal }) => {
      const { data, error, count } = await findProducts(restaurant.id, { ...filters, search })
        .order('name').order('id').range(page * pageSize, (page + 1) * pageSize - 1).abortSignal(signal)
      if (error || count === null) throw new Error('No pudimos cargar estos productos.')
      return { rows: z.array(rowSchema).parse(data), count }
    },
  })
  const pending = readingAll || list.isPending || search !== filters.search
  const total = list.data?.count ?? 0
  const rows = list.data?.rows ?? []
  function filter(key: keyof ProductFilters, value: string) {
    setFilters({ ...filters, [key]: value })
    setResetNotice(resetNotice || selection.size > 0)
    setSelection(new Set())
    setSelectionError('')
    setPage(0)
  }
  function select(ids: string[], include: boolean) {
    const next = new Set(selection)
    for (const id of ids) {
      if (include) next.add(id)
      else next.delete(id)
    }
    if (next.size > selectionLimit) {
      setSelectionError(`Podés cambiar hasta ${selectionLimit} productos por vez. Acotá los filtros.`)
      return
    }
    setSelectionError('')
    setResetNotice(false)
    setSelection(next)
  }
  async function selectAll() {
    setReadingAll(true)
    setSelectionError('')
    try {
      const ids = new Set<string>()
      let lastId = ''
      // Stable keyset pages avoid offset shifts as products are added or archived.
      while (ids.size < total) {
        let query = findProducts(restaurant.id, filters, true).order('id').limit(500)
        if (lastId) query = query.gt('id', lastId)
        const { data, error } = await query.abortSignal(AbortSignal.timeout(30000))
        if (error) throw new Error('No se pudieron seleccionar todos los resultados. Volvé a intentar.')
        const pageIds = z.array(z.object({ id: z.uuid() })).parse(data)
        if (!pageIds.length) break
        for (const row of pageIds) ids.add(row.id)
        const cursor = pageIds[pageIds.length - 1]!.id
        if (cursor === lastId) break
        lastId = cursor
      }
      if (ids.size !== total || total > selectionLimit) {
        await list.refetch()
        throw new Error('Los resultados cambiaron. Revisá la cantidad y repetí la selección.')
      }
      setSelection(ids)
      setResetNotice(false)
    } catch (error) {
      setSelectionError(error instanceof Error ? error.message : 'No se pudo completar la selección.')
    } finally { setReadingAll(false) }
  }
  const visibleIds = rows.map(row => row.id)
  const elsewhere = selection.size - visibleIds.filter(id => selection.has(id)).length
  const category = categories.data?.find(item => item.id === filters.category)?.name
  const scope = [
    safeProductSearch(filters.search) ? `Búsqueda «${safeProductSearch(filters.search)}»` : '',
    category ? `Categoría ${category}` : '',
    filters.promotion === 'with' ? 'Con precio promocional' : filters.promotion === 'without' ? 'Sin precio promocional' : '',
  ].filter(Boolean).join(' · ') || 'Catálogo completo'
  return <>
    <fieldset className="bulk-price-filters" disabled={readingAll}>
      <label className="field"><span>Buscar por nombre o código</span><input type="search" maxLength={120} value={filters.search} onChange={e => filter('search', e.target.value)} /></label>
      <label className="field"><span>Categoría</span><select value={filters.category} onChange={e => filter('category', e.target.value)}><option value="">Todas las categorías</option>{categories.data?.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
      <label className="field"><span>Precio promocional</span><select value={filters.promotion} onChange={e => filter('promotion', e.target.value)}><option value="">Todos</option><option value="with">Con precio promocional</option><option value="without">Sin precio promocional</option></select></label>
    </fieldset>
    {categories.isError ? <p className="form-error" role="alert">No se cargaron las categorías. <button type="button" onClick={() => void categories.refetch()}>Reintentar</button></p> : null}
    {resetNotice ? <p role="status">Al cambiar los filtros se limpió la selección.</p> : null}
    {list.isError ? <p className="form-error" role="alert">No se pudieron cargar los productos. <button type="button" onClick={() => void list.refetch()}>Reintentar</button></p> : null}
    <div className="bulk-price-group-actions">
      <span>{pending ? (readingAll ? 'Reuniendo productos…' : 'Buscando productos…') : `${total} ${total === 1 ? 'resultado' : 'resultados'}`}</span>
      <button className="button-secondary" type="button" disabled={pending || !rows.length} onClick={() => select(visibleIds, true)}>Seleccionar esta página</button>
      <button className="button-secondary" type="button" disabled={pending || !total || total > selectionLimit} onClick={() => void selectAll()}>Seleccionar todos los resultados</button>
    </div>
    {total > selectionLimit ? <p>Acotá los filtros para seleccionar hasta {selectionLimit} productos por operación.</p> : null}
    {selectionError ? <p className="form-error" role="alert">{selectionError}</p> : null}
    <div className="bulk-price-select-list" aria-label="Productos para seleccionar" aria-busy={pending}>
      {rows.map(row => <label className="bulk-price-select-row" key={row.id}>
        <input type="checkbox" aria-label={`Seleccionar ${row.name} (${row.code})`} disabled={pending} checked={selection.has(row.id)} onChange={event => select([row.id], event.target.checked)} />
        <span><strong>{row.name}</strong><small>{row.code}</small></span>
        <span className="bulk-price-amount">{formatMoney(row.base_price_cents, restaurant.currency_code, restaurant.locale)}{row.promotional_price_cents !== null && <small>Oferta cargada {formatMoney(row.promotional_price_cents, restaurant.currency_code, restaurant.locale)}</small>}</span>
      </label>)}
      {!total && !pending && !list.isError ? <p>No hay productos con estos filtros.</p> : null}
    </div>
    {!readingAll && <PricePagination page={page} total={total} onPage={setPage} label="Páginas de selección" />}
    <div className="bulk-price-footer"><div><strong role="status">{selection.size} {selection.size === 1 ? 'seleccionado' : 'seleccionados'}</strong>
      {elsewhere > 0 && <small>({elsewhere} fuera de esta página)</small>}
      {selection.size > 0 && <button className="bulk-text-button" type="button" disabled={readingAll} onClick={() => setSelection(new Set())}>Limpiar selección</button>}</div>
      <button className="button-primary" type="button" disabled={pending || list.isError || selection.size === 0} onClick={() => onNext(`${scope} · ${selection.size} de ${total} ${total === 1 ? 'resultado' : 'resultados'}`)}>Elegir el cambio</button>
    </div>
  </>
}
