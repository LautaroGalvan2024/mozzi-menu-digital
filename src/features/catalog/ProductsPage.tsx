import { useQueryClient } from '@tanstack/react-query'
import { ChevronDown, CircleCheck, CircleX, Eye, EyeOff, ImageIcon, ListOrdered, MoreHorizontal, Plus, Printer, Star } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { z } from 'zod'
import { ErrorPanel, EmptyState } from '../../components/Feedback'
import { AdminLoading } from '../../components/AdminFeedback'
import { AdminDataRegion, AdminDataWorkspace } from '../../components/AdminDataWorkspace'
import { PageHeader } from '../../components/PageHeader'
import { currentProductPrice, formatMoney } from '../../lib/money'
import { invalidateCatalogQueries } from '../../lib/catalog-cache'
import { responsiveAssetUrls } from '../../lib/images/responsive'
import { supabase } from '../../lib/supabase/client'
import { useRestaurantScope } from '../restaurants/RestaurantScope'
import { useRestaurant } from '../restaurants/useRestaurant'
import { ProductFamilies } from './ProductFamilies'
import { ProductFilterBar } from './ProductFilterBar'
import { inventoryPolicy, productPricing, saleStatus, stockDepleted } from './product-filters'
import { hasShelfSignOffer } from './shelf-sign-pricing'
import { useProductFilters } from './useProductFilters'
import { PAGE_SIZE, useProductList } from './useProductList'
import { ProductImagesExport } from './ProductImagesExport'
import { OfferOrderDialog } from './OfferOrderDialog'
import { ShelfSignSelectionDialog } from './ShelfSignControls'
import './catalog-tools.css'
import './catalog-admin.css'

type ToggleField='available'|'active'|'featured'

export function ProductsPage(){
  const location = useLocation()
  const savedCode = z.object({ restaurantId: z.string(), savedCode: z.string(), savedBasePriceCents: z.number().nullable(), cleanupPending: z.boolean() }).safeParse(location.state)
  const scope = useRestaurantScope()
  const restaurantId = scope.selected?.id ?? ''
  const restaurant = useRestaurant(scope.selected?.id)
  const client = useQueryClient()
  const [mutationError, setMutationError] = useState<string | null>(null)
  const [busyProductId, setBusyProductId] = useState<string | null>(null)
  const policy = inventoryPolicy(restaurant.data)
  const controls = useProductFilters(restaurantId, policy === 'tracked')
  const { search, filters, term, page, setPage } = controls
  const [orderEditor, setOrderEditor] = useState<string | null>(null)
  const [orderSaved, setOrderSaved] = useState<string | null>(null)
  const [shelfSignRestaurant, setShelfSignRestaurant] = useState<string | null>(null)
  useEffect(() => { setShelfSignRestaurant(null); setMutationError(null) }, [restaurantId])
  const query = useProductList({
    restaurantId: restaurant.isLoading || restaurant.error ? '' : restaurantId,
    search: term, category: filters.category, policy,
  }, filters, page)
  const { rows: products, count: total, pricingTime } = query
  const lastPage = Math.max(0, Math.ceil(total / PAGE_SIZE) - 1)
  useEffect(() => {
    if (!query.error && !query.pending && page > lastPage) setPage(lastPage, true)
  }, [query.error, query.pending, page, lastPage, setPage])
  if (restaurant.isLoading) return <AdminLoading label="Cargando productos…" variant="list" />
  if (restaurant.error) return <ErrorPanel>{restaurant.error.message}</ErrorPanel>
  const filtered = term || filters.category || filters.availability !== 'all' || filters.noStock || filters.noPhoto || filters.offer

  async function toggle(id:string,field:ToggleField,value:boolean){
    const restaurantId=scope.selected?.id
    if(!restaurantId||busyProductId)return
    setBusyProductId(id);setMutationError(null)
    const update=field==='available'?{available:value}:field==='active'?{active:value}:{featured:value}
    try {
      const { data, error } = await supabase.from('products').update(update).eq('id',id).eq('restaurant_id',restaurantId)
        .eq(field, !value).is('deleted_at', null).select('id').maybeSingle()
      if (error) throw error
      if (data?.id !== id) setMutationError('El producto cambió o ya no está disponible. Revisá el estado actualizado.')
      await invalidateCatalogQueries(client,restaurantId)
    } catch {
      setMutationError('No se pudo confirmar el cambio. Volvé a consultar el listado antes de reintentar.')
      await invalidateCatalogQueries(client, restaurantId)
    } finally { setBusyProductId(null) }
  }

  return <AdminDataWorkspace className="catalog-data-workspace">
    <PageHeader
      eyebrow="Catálogo"
      title="Productos"
      description="Precios, disponibilidad y variantes de tu catálogo."
    />
    {savedCode.success && savedCode.data.restaurantId === scope.selected?.id ? <p className="form-success mb-4" role="status">Producto guardado. Código / SKU: <strong>{savedCode.data.savedCode}</strong>{savedCode.data.savedBasePriceCents !== null ? ` · Precio base confirmado: ${formatMoney(savedCode.data.savedBasePriceCents, restaurant.data?.currency_code, restaurant.data?.locale)}` : ''}{savedCode.data.cleanupPending ? ' · La foto anterior quedó pendiente de limpieza.' : ''}</p> : null}
    {orderSaved && orderSaved === scope.selected?.id ? <p className="form-success mb-4" role="status">El orden de tus ofertas se guardó correctamente.</p> : null}
    <AdminDataRegion className="catalog-data-region">
    <div className="admin-toolbar catalog-command-bar">
      <ProductFilterBar key={restaurantId} restaurantId={restaurantId} controls={controls}
        trackStock={policy === 'tracked'} count={total} updating={query.fetching} />
      <div className="catalog-command-actions">
        <Link className="button-primary" to="/admin/catalogo/productos/nuevo"><Plus className="h-4 w-4" aria-hidden/>Nuevo producto</Link>
        <Link className="button-secondary" to={'/admin/catalogo/productos/actualizar-precios' + (search ? '?buscar=' + encodeURIComponent(search) : '')}>Actualizar precios</Link>
        <ProductFamilies key={scope.selected?.id} />
        {scope.selected && restaurant.data?.store_enabled ? <button type="button" className="button-secondary" aria-haspopup="dialog" onClick={() => {
          setOrderSaved(null)
          setOrderEditor(scope.selected?.id ?? null)
        }}><ListOrdered className="h-4 w-4" aria-hidden />Ordenar ofertas</button> : null}
        <details className="catalog-command-menu" onKeyDown={event => { if (event.key === 'Escape') { event.currentTarget.open = false; event.currentTarget.querySelector('summary')?.focus() } }}>
          <summary className="button-secondary list-none [&::-webkit-details-marker]:hidden">Más acciones<ChevronDown className="h-4 w-4" aria-hidden /></summary>
          <div className="catalog-command-menu-popover">
            {restaurant.data && scope.selected ? <button type="button" className="catalog-command-menu-action" aria-haspopup="dialog" onClick={event => {
              const menu = event.currentTarget.closest('details')
              if (menu) {
                menu.open = false
                menu.querySelector('summary')?.focus()
              }
              setShelfSignRestaurant(restaurant.data.id)
            }}><Printer className="h-4 w-4" aria-hidden />Impresión para góndola</button> : null}
            {scope.selected ? <ProductImagesExport key={`images-${scope.selected.id}`} restaurantId={scope.selected.id} /> : null}
          </div>
        </details>
      </div>
    </div>
    {mutationError?<p className="form-error mb-5" role="alert">{mutationError}</p>:null}
    {query.error ? <ErrorPanel>No se pudieron cargar los productos. <button type="button" className="underline" onClick={() => void query.retry()}>Reintentar</button></ErrorPanel> :
      query.loading ? <AdminLoading label="Cargando productos…" variant="list" /> :
      products.length === 0 ? <div className="admin-data-results admin-data-scroll">
        <EmptyState title={filtered ? 'Sin resultados' : 'Todavía no hay productos'}
          description={filtered ? 'Probá con otro nombre o código, o quitá algún filtro.' : 'Creá tu primer producto desde el botón de arriba.'} />
      </div> : <div className="admin-table-shell admin-data-results admin-data-scroll catalog-products-list rounded-xl border border-stone-200 bg-white">
      <div className="catalog-product-heading" aria-hidden><span>Producto</span><div><span>Estado</span><span>Precio</span></div><span /></div>
      {products.map((row)=>{
        const image = responsiveAssetUrls(row.image_path ?? row.product_families?.image_path ?? null)
        const busy = busyProductId === row.id
        const pricing = productPricing(row)
        const currentPrice = currentProductPrice(pricing, pricingTime)
        const hasPromotion = currentPrice < row.base_price_cents
        const status = saleStatus(row, policy)
        const depleted = status !== 'Sin stock' && stockDepleted(row, policy)
        return <article className="catalog-product-line" key={row.id}>
          <Link to={`/admin/catalogo/productos/${row.id}`} className="catalog-product-identity flex items-center gap-3 rounded-lg focus-visible:outline-offset-4">
            {image.src?<img src={image.src} srcSet={image.srcSet} sizes="48px" alt="" loading="lazy" decoding="async" className="h-12 w-12 shrink-0 rounded-lg border border-stone-100 object-cover"/>:<span className="grid h-12 w-12 shrink-0 place-items-center rounded-lg bg-stone-100 text-stone-400"><ImageIcon className="h-5 w-5" aria-hidden/></span>}
            <div className="min-w-0">
              <h2 className="break-words text-sm font-semibold leading-5 text-stone-950">{row.name}{row.featured ? <Star className="ml-1.5 inline h-3.5 w-3.5 text-stone-400" aria-label="Destacado" /> : null}</h2>
              <p className="mt-1 break-words text-xs text-stone-600">{row.categories?.name??'Sin categoría'} <span aria-hidden>·</span> {row.code}</p>
            </div>
          </Link>
          <div className="catalog-product-details">
            <p className="catalog-product-state">
              <span className="catalog-state-badge" data-tone={status === 'Disponible' ? 'success' : status === 'Ficha oculta' || status === 'Categoría oculta' || status === 'Oculto' ? 'neutral' : 'warning'}>
                {status}
              </span>
              {depleted && <span className="catalog-state-badge" data-tone="warning">Sin stock</span>}
            </p>
            <div className="catalog-product-price text-sm font-semibold tabular-nums text-stone-950">
              <p>{formatMoney(currentPrice, restaurant.data?.currency_code, restaurant.data?.locale)}</p>
              {!hasPromotion && hasShelfSignOffer(pricing, pricingTime) && <p className="text-xs font-normal text-stone-600">Oferta por cantidad</p>}
              {hasPromotion ? <p className="mt-0.5 text-xs font-normal text-stone-500 line-through">{formatMoney(row.base_price_cents, restaurant.data?.currency_code, restaurant.data?.locale)}</p> : null}
            </div>
          </div>
          <div className="catalog-product-control flex items-center justify-end gap-1">
            <Link className="hidden rounded-lg px-2 py-2 text-sm font-medium text-stone-600 hover:text-stone-950 sm:block" aria-label={`Editar ${row.name}`} to={`/admin/catalogo/productos/${row.id}`}>Editar</Link>
            <details className="catalog-product-actions relative" name="product-actions" onToggle={event => { const details=event.currentTarget; if(!details.open){delete details.dataset.placement;return} const menu=details.querySelector<HTMLElement>('.catalog-product-actions-menu');const viewport=details.closest<HTMLElement>('.catalog-products-list');if(!menu||!viewport)return;const trigger=details.getBoundingClientRect();const bounds=viewport.getBoundingClientRect();const below=bounds.bottom-trigger.bottom;const above=trigger.top-bounds.top;details.dataset.placement=below<menu.offsetHeight&&above>below?'top':'bottom' }} onKeyDown={event => { if (event.key === 'Escape') { event.currentTarget.open = false; event.currentTarget.querySelector('summary')?.focus() } }}>
              <summary className="icon-button list-none [&::-webkit-details-marker]:hidden" aria-label={`Opciones de ${row.name}`}><MoreHorizontal className="h-5 w-5" aria-hidden /></summary>
              <div className="catalog-product-actions-menu absolute right-0 z-20 grid w-60 gap-1 rounded-xl border border-stone-200 bg-white p-1.5 shadow-lg">
                <Link className="rounded-lg px-3 py-2.5 text-sm hover:bg-stone-50" to={`/admin/catalogo/productos/${row.id}`}>Editar producto</Link>
                <button type="button" disabled={Boolean(busyProductId)} aria-pressed={row.available} aria-label={`${row.available?'Disponible':'No disponible'}: ${row.name}`} className="flex min-h-10 items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-stone-700 hover:bg-stone-50 disabled:opacity-50" onClick={()=>void toggle(row.id,'available',!row.available)}>{row.available?<CircleX className="h-4 w-4" aria-hidden/>:<CircleCheck className="h-4 w-4" aria-hidden/>}{row.available?'Marcar no disponible':'Marcar disponible'}</button>
                <button type="button" disabled={Boolean(busyProductId)} aria-pressed={row.active} aria-label={`${row.active?'Activo':'Oculto'}: ${row.name}`} className="flex min-h-10 items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-stone-700 hover:bg-stone-50 disabled:opacity-50" onClick={()=>void toggle(row.id,'active',!row.active)}>{row.active?<EyeOff className="h-4 w-4" aria-hidden/>:<Eye className="h-4 w-4" aria-hidden/>}{row.active?'Ocultar producto':'Mostrar producto'}</button>
                <button type="button" disabled={Boolean(busyProductId)} aria-pressed={row.featured} aria-label={`${row.featured?'Destacado':'Sin destacar'}: ${row.name}`} className="flex min-h-10 items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-stone-700 hover:bg-stone-50 disabled:opacity-50" onClick={()=>void toggle(row.id,'featured',!row.featured)}><Star className="h-4 w-4" aria-hidden/>{row.featured?'Quitar destacado':'Destacar producto'}</button>
                {busy ? <p role="status" className="px-3 py-2 text-xs text-stone-500">Guardando…</p> : null}
              </div>
            </details>
          </div>
        </article>
      })}
    </div>}
    {!query.error && total>PAGE_SIZE?<nav className="admin-data-pagination" aria-label="Páginas de productos"><p className="text-sm text-stone-500">Página {page+1} de {Math.max(1,Math.ceil(total/PAGE_SIZE))}</p><div className="flex gap-2"><button className="button-secondary" type="button" disabled={page===0||query.fetching} onClick={()=>setPage(page - 1)}>Anterior</button><button className="button-secondary" type="button" disabled={(page+1)*PAGE_SIZE>=total||query.fetching} onClick={()=>setPage(page + 1)}>Siguiente</button></div></nav>:null}
    </AdminDataRegion>
    {shelfSignRestaurant && restaurant.data?.id === shelfSignRestaurant && scope.selected?.id === shelfSignRestaurant
      ? <ShelfSignSelectionDialog key={shelfSignRestaurant} restaurant={restaurant.data} initialSearch={search} onClose={() => setShelfSignRestaurant(null)} />
      : null}
    {orderEditor && orderEditor === scope.selected?.id && restaurant.data?.store_enabled ? <OfferOrderDialog key={orderEditor}
      restaurantId={orderEditor} currency={restaurant.data.currency_code} locale={restaurant.data.locale}
      onClose={() => setOrderEditor(null)}
      onSaved={() => {
        setOrderSaved(orderEditor)
        setOrderEditor(null)
        void invalidateCatalogQueries(client, orderEditor)
      }} /> : null}
  </AdminDataWorkspace>
}
