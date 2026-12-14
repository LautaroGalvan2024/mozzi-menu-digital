import { startTransition, useEffect, useMemo, useOptimistic, useState } from 'react'
import { useSearchParams } from 'react-router'
import { z } from 'zod'
import { useDebouncedValue } from '../../lib/useDebouncedValue'
import { safeProductSearch } from './product-search'
import { initialFilters, type ProductFilters } from './product-filters'

const parameters = ['buscar', 'disponibilidad', 'categoria', 'sinFoto', 'oferta', 'sinStock', 'pagina']

export function useProductFilters(restaurantId: string, trackStock: boolean) {
  const [location, setParams] = useSearchParams()
  // Reflect keystrokes and checkbox changes while the router commits navigation.
  const [params, preview] = useOptimistic(location)
  const [owner, setOwner] = useState(restaurantId)
  const switching = !!owner && owner !== restaurantId
  const search = switching ? '' : params.get('buscar') ?? ''
  const draft = useMemo(() => ({ restaurantId, search }), [restaurantId, search])
  const debounced = useDebouncedValue(draft)
  const term = search && debounced.restaurantId === restaurantId ? safeProductSearch(debounced.search.normalize('NFC')) : ''
  const filters = useMemo<ProductFilters>(() => {
    if (switching) return initialFilters
    const availability = params.get('disponibilidad')
    return {
      availability: availability === 'si' ? 'available' : availability === 'no' ? 'unavailable' : 'all',
      category: z.uuid().safeParse(params.get('categoria')).data ?? '',
      offer: params.get('oferta') === '1',
      noPhoto: params.get('sinFoto') === '1',
      noStock: trackStock && params.get('sinStock') === '1',
    }
  }, [params, switching, trackStock])
  const requested = Number(params.get('pagina'))
  const page = !switching && Number.isInteger(requested) && requested > 0 && requested <= 1_000_000 ? requested - 1 : 0

  useEffect(() => {
    if (!restaurantId || owner === restaurantId) return
    if (switching && parameters.some(key => location.has(key))) {
      const next = new URLSearchParams(location)
      for (const key of parameters) next.delete(key)
      setParams(next, { replace: true })
      return
    }
    setOwner(restaurantId)
  }, [location, restaurantId, switching, setParams, owner])

  function write(next: ProductFilters, input: string, index: number, replace = false) {
    const updated = new URLSearchParams(params)
    for (const key of parameters) updated.delete(key)
    if (input) updated.set('buscar', input)
    if (next.availability !== 'all') updated.set('disponibilidad', next.availability === 'available' ? 'si' : 'no')
    if (next.category) updated.set('categoria', next.category)
    if (next.noPhoto) updated.set('sinFoto', '1')
    if (next.offer) updated.set('oferta', '1')
    if (trackStock && next.noStock) updated.set('sinStock', '1')
    if (index) updated.set('pagina', String(index + 1))
    startTransition(() => {
      preview(updated)
      setParams(updated, { replace, preventScrollReset: true })
    })
  }

  return {
    search, term, filters, page,
    setPage: (index: number, replace = false) => write(filters, search, index, replace),
    setSearch: (value: string) => write(filters, value, 0, true),
    change: (values: Partial<ProductFilters>) => write({ ...filters, ...values }, search, 0),
    clear: () => write(initialFilters, '', 0),
  }
}
