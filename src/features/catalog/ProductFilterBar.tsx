import { useQuery } from '@tanstack/react-query'
import { Search, SlidersHorizontal, X } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { z } from 'zod'
import { queryKeys } from '../../lib/queryKeys'
import { supabase } from '../../lib/supabase/client'
import type { Availability, ProductFilters } from './product-filters'
import type { useProductFilters } from './useProductFilters'

const quickOptions = [
  ['noPhoto', 'Sin foto'], ['offer', 'Oferta activa'], ['noStock', 'Sin stock'],
] as const
const availabilityLabels = { all: 'Todos', available: 'Disponibles', unavailable: 'No disponibles' }

type Props = {
  restaurantId: string
  trackStock: boolean
  controls: ReturnType<typeof useProductFilters>
  count: number
  updating: boolean
}

export function ProductFilterBar({ restaurantId, trackStock, controls, count, updating }: Props) {
  const { filters, search, setSearch, change, clear } = controls
  const [expanded, setExpanded] = useState(false)
  const detailsId = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const categories = useQuery({
    queryKey: [...queryKeys.categories(restaurantId), 'product-filters'],
    enabled: !!restaurantId && (expanded || !!filters.category),
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.from('categories').select('id,name')
        .eq('restaurant_id', restaurantId).is('deleted_at', null).order('name').abortSignal(signal)
      if (error) throw new Error('No se pudieron cargar las categorías.')
      return z.array(z.object({ id: z.uuid(), name: z.string() })).parse(data)
    },
  })
  const category = categories.data?.find(item => item.id === filters.category)
  const options = quickOptions.filter(([key]) => key !== 'noStock' || trackStock)
  const secondary = Number(Boolean(filters.category)) + options.filter(([key]) => filters[key]).length
  const active: { label: string; reset: Partial<ProductFilters> }[] = []
  if (filters.availability !== 'all') active.push({ label: availabilityLabels[filters.availability], reset: { availability: 'all' } })
  if (filters.category) active.push({ label: category?.name ?? 'Categoría', reset: { category: '' } })
  for (const [key, label] of options) if (filters[key]) active.push({ label, reset: { [key]: false } })

  return <div className="product-filters" role="search" aria-label="Productos" onKeyDown={event => {
    if (event.key === 'Escape' && expanded) { setExpanded(false); trigger.current?.focus() }
  }}>
    <label className="catalog-command-search relative block">
      <span className="sr-only">Buscar productos</span>
      <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-stone-400" aria-hidden />
      <input ref={input} className="h-11 w-full rounded-xl border border-stone-300 bg-white pl-10 pr-4 text-sm outline-none transition duration-150 placeholder:text-stone-400 hover:border-stone-400 focus:border-orange-500 focus:ring-3 focus:ring-orange-100" placeholder="Buscar por nombre o código" value={search} onChange={event => setSearch(event.target.value)} />
    </label>
    <label className="field">
      <span>Disponibilidad</span>
      <select value={filters.availability} onChange={event => change({ availability: event.target.value as Availability })}>
        {Object.entries(availabilityLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
    </label>
    <button ref={trigger} type="button" className="button-secondary" aria-expanded={expanded} aria-controls={detailsId} onClick={() => setExpanded(value => !value)}>
      <SlidersHorizontal aria-hidden size={16} />Filtros{secondary ? ' (' + secondary + ')' : ''}
    </button>
    <div id={detailsId} className="product-filter-options" hidden={!expanded}>
      <label className="field">
        <span>Categoría</span>
        <select value={filters.category} onChange={event => change({ category: event.target.value })}>
          <option value="">Todas las categorías</option>
          {filters.category && !category && <option value={filters.category}>{categories.isLoading ? 'Cargando…' : 'Categoría no disponible'}</option>}
          {categories.data?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      {categories.isError && <p role="alert" className="form-error">No se cargaron las categorías. <button className="underline" type="button" onClick={() => void categories.refetch()}>Reintentar</button></p>}
      {options.map(([key, label]) => <label key={key} className="check-field">
        <input type="checkbox" checked={filters[key]} onChange={event => change({ [key]: event.target.checked })} />{label}
      </label>)}
    </div>
    <div className="product-filter-summary">
      <p className="catalog-command-count" role="status">{count} {count === 1 ? 'producto' : 'productos'}{updating ? ' · Actualizando…' : ''}</p>
      {active.map(({ label, reset }) => <button type="button" className="product-filter-tag" key={Object.keys(reset)[0]}
        aria-label={'Quitar filtro ' + label} onClick={() => { change(reset); trigger.current?.focus() }}>
        <span>{label}</span><X size={14} aria-hidden />
      </button>)}
      {(search || active.length > 0) && <button type="button" className="product-filter-clear" onClick={() => { clear(); input.current?.focus() }}>Limpiar filtros</button>}
    </div>
  </div>
}
