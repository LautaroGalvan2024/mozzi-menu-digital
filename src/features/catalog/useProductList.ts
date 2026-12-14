import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { z } from 'zod'
import { queryKeys } from '../../lib/queryKeys'
import { supabase } from '../../lib/supabase/client'
import { usePromotionBoundary } from '../../lib/usePromotionBoundary'
import {
  candidateSchema, matchesProduct, productPricing, productSchema,
  type Candidate, type InventoryPolicy, type ProductFilters,
} from './product-filters'

export const PAGE_SIZE = 50
const batchSize = 500
const priceFields = 'base_price_cents,promotional_price_cents,promotion_starts_at,promotion_ends_at,quantity_threshold_minimum,quantity_threshold_unit_price_cents,product_quantity_prices(quantity,total_price_cents,active)'
const stockFields = 'inventory_balances(on_hand,reserved)'
const statusFields = 'id,active,available,product_families(image_path,active)'
const rowFields = [statusFields, 'categories(name,active,deleted_at)', 'name,code,image_path,featured,sort_order,category_id', priceFields]
const loadError = 'No se pudieron cargar los productos.'

type Scope = { restaurantId: string; search: string; policy: InventoryPolicy; category: string }

function productRequest(scope: Scope, fields: string[], count: boolean) {
  const { search, restaurantId, category, policy } = scope
  const select = [...fields, ...(policy === 'tracked' ? [stockFields] : [])].join(',')
  const options = count ? { count: 'exact' as const } : {}
  const request = search
    ? supabase.rpc('search_admin_products', { p_restaurant_id: restaurantId, p_search: search }, { get: true, ...options }).select(select)
    : supabase.from('products').select(select, options).eq('restaurant_id', restaurantId).is('deleted_at', null)
  return category ? request.eq('category_id', category) : request
}

// Cross-column comparisons (reserved vs on hand, effective price vs base) cannot
// be expressed by a PostgREST filter. Read only the required fields in stable
// batches, then fetch display data for the selected page. Never cap the catalog
// at the API response limit or send a catalog-sized list of IDs in a URL.
async function loadCandidates(scope: Scope, filters: ProductFilters, signal: AbortSignal) {
  const fields = [statusFields, 'categories(active,deleted_at)', 'sort_order']
  if (filters.offer) fields.push(priceFields)
  const rows: Candidate[] = []
  let total: number | null = null
  do {
    signal.throwIfAborted()
    const request = productRequest(scope, fields, total === null)
    if (filters.noPhoto) request.is('image_path', null)
    if (filters.availability === 'available') request.eq('active', true).eq('available', true)
    const { data, count, error } = await request.order('sort_order').order('id')
      .range(rows.length, rows.length + batchSize - 1).abortSignal(signal)
    if (error || !data) throw new Error(loadError)
    if (!data.length) break
    total ??= count
    rows.push(...z.array(candidateSchema).parse(data))
  } while (total === null || rows.length < total)
  return rows
}

export function useProductList(scope: Scope, filters: ProductFilters, page: number) {
  const key = queryKeys.products(scope.restaurantId)
  const indexed = filters.availability !== 'all' || filters.noPhoto || filters.offer || filters.noStock
  const candidates = useQuery({
    queryKey: [...key, 'candidates', scope, filters],
    enabled: Boolean(scope.restaurantId) && indexed,
    queryFn: ({ signal }) => loadCandidates(scope, filters, signal),
    gcTime: 60_000,
    refetchOnWindowFocus: true,
  })
  const windows = useMemo(() => filters.offer ? candidates.data?.map(productPricing) ?? [] : [], [filters.offer, candidates.data])
  const boundary = usePromotionBoundary(windows)
  const ids = useMemo(() => {
    if (!indexed || !candidates.data) return null
    const now = new Date(Math.max(boundary, candidates.dataUpdatedAt))
    return candidates.data.filter(row => matchesProduct(row, filters, scope.policy, now)).map(row => row.id)
  }, [boundary, candidates.data, candidates.dataUpdatedAt, filters, indexed, scope.policy])
  const start = page * PAGE_SIZE
  const pageIds = ids?.slice(start, start + PAGE_SIZE)
  const blank = indexed && !pageIds?.length
  const list = useQuery<{ rows: z.infer<typeof productSchema>[]; count: number }>({
    queryKey: [...key, 'list', scope, page, pageIds],
    enabled: Boolean(scope.restaurantId) && (!indexed || !!pageIds?.length),
    placeholderData: (previous, previousQuery) => !indexed && previousQuery?.queryKey[1] === scope.restaurantId ? previous : undefined,
    queryFn: async ({ signal }) => {
      const request = productRequest(scope, rowFields, !pageIds)
      if (pageIds) request.in('id', pageIds)
      const offset = pageIds ? 0 : start
      const { data, count, error } = await request.order('sort_order').order('id')
        .range(offset, offset + PAGE_SIZE - 1).abortSignal(signal)
      if (error) throw new Error(loadError)
      const rows = z.array(productSchema).parse(data)
      return { rows, count: count ?? rows.length }
    },
    refetchOnWindowFocus: true,
  })
  const rows = blank ? [] : list.data?.rows ?? []
  const displayTime = usePromotionBoundary(rows.map(productPricing))
  return {
    rows, count: ids?.length ?? list.data?.count ?? 0,
    pricingTime: new Date(Math.max(displayTime, list.dataUpdatedAt)),
    loading: candidates.isLoading || list.isLoading,
    fetching: candidates.isFetching || list.isFetching,
    error: candidates.error || (!blank && list.error),
    pending: !scope.restaurantId || list.isPlaceholderData || candidates.isFetching || list.isFetching,
    retry: () => candidates.error ? candidates.refetch() : list.refetch(),
  }
}
