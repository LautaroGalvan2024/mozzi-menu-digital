import { ArrowLeft, ArrowRight, Clock3, LoaderCircle, Minus, Package, Plus, Search, ShoppingBag, Store, Truck, X } from 'lucide-react'
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { Link, useLocation, useNavigate, useNavigationType, useParams, useSearchParams } from 'react-router'
import { useStoreAccount } from '../account/StoreAccount'
import { useQuery } from '@tanstack/react-query'
import { ErrorPanel, LoadingScreen } from '../../components/Feedback'
import { cartProductName } from '../../lib/catalog-presentation'
import { commercePath } from '../../lib/commerce-channel'
import { responsiveAssetUrls } from '../../lib/images/responsive'
import { currentProductPrice, formatMoney } from '../../lib/money'
import { queryKeys } from '../../lib/queryKeys'
import { useDebouncedValue } from '../../lib/useDebouncedValue'
import type { CartLine, PublicCatalogGroup, PublicProduct, PublicRestaurant, PublicStoreCatalogSection } from '../../types/domain'
import { describeOrderLimits, orderLimitsFor } from '../cart/cartOrderLimits'
import { CartStorageWarning } from '../cart/CartStorageWarning'
import { useCart } from '../cart/CartProvider'
import { fetchPublicCatalogGroup } from '../public-menu/api'
import { usePublicStoreCatalog } from '../public-menu/usePublicCatalog'
import { readPaymentRecovery } from './payment-recovery'
import { StoreCategoryFilters } from './StoreCategoryFilters'
import { StoreQuantityInput } from './StoreQuantityInput'
import { productBenefit, purchasablePrice, StoreProductConfigurator, StoreProductMedia, StoreServerTimeContext, useStoreServerTime } from './StoreProductConfigurator'
import './store-theme.css'
import './public-store.css'

const CategoryIconGraphic = lazy(() => import('../../lib/category-icons').then(module => ({ default: module.CategoryIconGraphic })))
const ActiveCampaignBanners = lazy(() => import('../campaigns/ActiveCampaignBanners').then(module => ({ default: module.ActiveCampaignBanners })))
const ProductDialog = lazy(() => import('../public-menu/ProductDialog').then(module => ({ default: module.ProductDialog })))
const RestaurantHoursDialog = lazy(() => import('../public-menu/RestaurantHoursDialog').then(module => ({ default: module.RestaurantHoursDialog })))
const INITIAL_VISIBLE_GROUPS = 12
const SECTIONS = new Set<PublicStoreCatalogSection>(['all', 'featured', 'offers'])
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
type ProductSelection = { product: PublicProduct; variants: PublicProduct[] }

function representative(group: PublicCatalogGroup, now: Date, preferred?: (variant: PublicProduct) => boolean) {
  const available = group.variants.filter(variant => variant.available)
  const candidates = available.length ? available : group.variants
  const preferredCandidates = preferred ? candidates.filter(preferred) : []
  const pricedCandidates = preferredCandidates.length ? preferredCandidates : candidates
  const product = pricedCandidates.reduce((best, candidate) => currentProductPrice(candidate, now) < currentProductPrice(best, now) ? candidate : best, pricedCandidates[0]!)
  return { ...product, family: group.family ?? product.family }
}

function directLine(product: PublicProduct, familyImagePath: string | null, now: Date): CartLine {
  return { key: crypto.randomUUID(), productId: product.id, productName: cartProductName(product), productImagePath: product.imagePath ?? familyImagePath, quantity: 1, notes: '', unitPriceCents: currentProductPrice(product, now), quantityPrices: product.quantityPrices, quantityThreshold: product.quantityThreshold ?? null, selectedOptions: [] }
}

function ProductCard({ group, section, restaurant, acceptsOrders, detailState, onOpen, onConfigure, onAdd }: { group: PublicCatalogGroup; section: PublicStoreCatalogSection; restaurant: PublicRestaurant; acceptsOrders: boolean; detailState: { from: string }; onOpen: () => void; onConfigure: (selection: ProductSelection) => void; onAdd: (line: CartLine, name: string) => void }) {
  const cart = useCart()
  const now = useStoreServerTime()
  const product = representative(group, now, section === 'offers' ? variant => Boolean(productBenefit(variant, restaurant, now)) : undefined)
  const purchasable = group.variants.some(variant => variant.available)
  const { maxUnits } = orderLimitsFor(restaurant.maxOrderUnits)
  const simple = !group.family && group.variants.length === 1 && product.optionGroups.length === 0
  const line = simple ? cart.lines.find(candidate => candidate.productId === product.id && !candidate.notes && candidate.selectedOptions.length === 0) : undefined
  const price = section === 'offers' ? currentProductPrice(product, now) : purchasablePrice(group, now)
  const benefit = productBenefit(product, restaurant, now)
  const filterSearch = detailState.from.includes('?') ? detailState.from.slice(detailState.from.indexOf('?')) : ''
  const path = `${commercePath(restaurant.slug, 'store', `/producto/${group.id}`)}${filterSearch}`
  const money = (amount: number) => formatMoney(amount, restaurant.currencyCode, restaurant.locale)
  const configure = () => onConfigure({ product: product.available ? product : group.variants.find(variant => variant.available) ?? group.variants[0]!, variants: group.variants })
  const productDetailState = { ...detailState, selectedProductId: product.id }

  return <article className={`store-product-card ${line ? 'is-in-cart' : ''}`}>
    <Link className="store-card-media-link" to={path} state={productDetailState} onClick={onOpen} aria-label={`Ver ${group.family?.name ?? product.name}`}><div className="store-card-image"><StoreProductMedia product={product} familyImagePath={group.family?.imagePath ?? null} />{!purchasable ? <span className="store-sold-out">Agotado</span> : benefit?.kind === 'promotion' ? <span className="store-offer-badge">{benefit.label}</span> : null}</div></Link>
    <div className="store-card-content">
      <Link className="store-card-title-link" to={path} state={productDetailState} onClick={onOpen}><h3>{group.family?.name ?? product.name}</h3></Link>
      <div className="store-card-price-row">
        <p className="store-card-price"><span>{group.family && section !== 'offers' ? 'Desde · por unidad' : benefit?.kind === 'promotion' ? 'Oferta por unidad' : 'Precio por unidad'}</span>{money(price)}</p>
        {benefit ? <p className={`store-card-benefit is-${benefit.kind}`}><strong>{benefit.label}</strong><span>{benefit.detail}</span></p> : null}
      </div>
      <div className="store-card-action">{line ? <div className="store-card-quantity" aria-label={`Cantidad de ${product.name}`}><button type="button" aria-label={`Quitar uno de ${product.name}`} onClick={() => line.quantity === 1 ? cart.removeLine(line.key) : cart.updateQuantity(line.key, line.quantity - 1)}><Minus aria-hidden /></button><StoreQuantityInput max={maxUnits} label={`Cantidad de ${product.name}`} quantity={line.quantity} onQuantityChange={quantity => cart.updateQuantity(line.key, quantity)} /><button type="button" aria-label={`Agregar otro ${product.name}`} disabled={line.quantity >= maxUnits} onClick={() => cart.updateQuantity(line.key, line.quantity + 1)}><Plus aria-hidden /></button></div> : <button type="button" className="store-card-add" disabled={!purchasable || !acceptsOrders} onClick={() => simple ? onAdd(directLine(product, group.family?.imagePath ?? null, now), product.name) : configure()}>{purchasable ? simple ? 'Agregar' : 'Elegir opciones' : 'Agotado'}{purchasable ? <Plus aria-hidden /> : null}</button>}</div>
    </div>
  </article>
}

function ProductShelf({ id, title, section, groups, restaurant, acceptsOrders, detailState, onOpen, onSection, onConfigure, onAdd }: { id: string; title: string; section: PublicStoreCatalogSection; groups: PublicCatalogGroup[]; restaurant: PublicRestaurant; acceptsOrders: boolean; detailState: { from: string }; onOpen: () => void; onSection: (section: PublicStoreCatalogSection) => void; onConfigure: (selection: ProductSelection) => void; onAdd: (line: CartLine, name: string) => void }) {
  if (!groups.length) return null
  return <section className="store-shelf" aria-labelledby={id}><div className="store-section-heading"><div><h2 id={id}>{title}</h2></div><button type="button" onClick={() => onSection(section)}>Ver todos<ArrowRight aria-hidden /></button></div><div className="store-shelf-track">{groups.slice(0, 8).map(group => <ProductCard key={group.id} group={group} section={section} restaurant={restaurant} acceptsOrders={acceptsOrders} detailState={detailState} onOpen={onOpen} onConfigure={onConfigure} onAdd={onAdd} />)}</div></section>
}

export function PublicStorePage() {
  const account = useStoreAccount()
  const navigate = useNavigate()
  const { restaurantSlug, productId } = useParams()
  const location = useLocation()
  const navigationType = useNavigationType()
  const [params, setParams] = useSearchParams()
  const productsRequested = params.get('ver') === 'productos' || location.hash === '#store-products'
  const cart = useCart()
  const { activateRestaurant, reconcileProducts } = cart
  const sectionParam = params.get('section')
  const section: PublicStoreCatalogSection = sectionParam && SECTIONS.has(sectionParam as PublicStoreCatalogSection) ? sectionParam as PublicStoreCatalogSection : 'all'
  const urlQuery = params.get('q') ?? ''
  const categoryParam = params.get('category') ?? ''
  const urlCategory = UUID.test(categoryParam) ? categoryParam : ''
  const [search, setSearch] = useState(urlQuery)
  const [selection, setSelection] = useState<ProductSelection | null>(null)
  const [showHours, setShowHours] = useState(false)
  const [coverPortrait, setCoverPortrait] = useState(false)
  const [announcement, setAnnouncement] = useState('')
  const [clientOpenedAt] = useState(() => new Date())
  const [catalogMounted, setCatalogMounted] = useState(() => {
    if (productId || location.search || location.hash || location.state || navigationType !== 'POP' || typeof window === 'undefined' || typeof window.matchMedia !== 'function' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return true
    const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
    if (navigation && navigation.type !== 'navigate') return true
    try {
      return sessionStorage.getItem(`mozzi:store-scroll:${restaurantSlug ?? ''}:${location.pathname}${location.search}`) !== null
    } catch { return true }
  })
  const productsRef = useRef<HTMLElement>(null)
  const scrolledLocation = useRef<string | null>(null)
  const pendingShelfAnchor = useRef<{ key: string; top: number } | null>(null)
  const searchEdited = useRef(false)
  const pendingSearchNavigation = useRef<string | null>(null)
  const debouncedSearch = useDebouncedValue(search, 300)
  const showMerchandising = !productId && !search.trim() && !urlCategory && section === 'all'
  const catalog = usePublicStoreCatalog(restaurantSlug, section, urlCategory, debouncedSearch, 24)
  const offers = usePublicStoreCatalog(showMerchandising ? restaurantSlug : undefined, 'offers', '', '', 8)
  const featured = usePublicStoreCatalog(showMerchandising ? restaurantSlug : undefined, 'featured', '', '', 8)
  const categoryIsInvalid = Boolean(urlCategory && catalog.meta.data && !catalog.meta.data.categories.some(category => category.id === urlCategory))
  const catalogReady = catalogMounted && !catalog.isLoading && Boolean(catalog.meta.data) && !categoryIsInvalid
  const shelvesReady = !showMerchandising || (!offers.isLoading && !featured.isLoading)
  const filterKey = `${restaurantSlug ?? ''}:${section}:${urlCategory}:${debouncedSearch.trim()}`
  const [visibleState, setVisibleState] = useState({ key: filterKey, count: INITIAL_VISIBLE_GROUPS })
  const visibleCount = visibleState.key === filterKey ? visibleState.count : INITIAL_VISIBLE_GROUPS
  const groupQuery = useQuery({ queryKey: queryKeys.publicCatalog.group(restaurantSlug, 'store', productId), queryFn: () => fetchPublicCatalogGroup(restaurantSlug ?? '', productId ?? '', 'store'), enabled: Boolean(restaurantSlug && productId), staleTime: Number.POSITIVE_INFINITY, retry: 1 })
  const storeNowMs = catalog.serverNow ? Date.parse(catalog.serverNow) : clientOpenedAt.getTime()
  const storeNow = new Date(storeNowMs)

  useEffect(() => {
    if (catalogMounted || catalog.isLoading || !catalog.meta.data) return
    // Give the header its first paint before laying out the catalog. Requests
    // and pagination already run above; this only splits the initial DOM work.
    let nextFrame = 0
    const reveal = () => setCatalogMounted(true)
    const firstFrame = requestAnimationFrame(() => { nextFrame = requestAnimationFrame(reveal) })
    const fallback = window.setTimeout(reveal, 100)
    window.addEventListener('wheel', reveal, { passive: true, once: true })
    window.addEventListener('touchmove', reveal, { passive: true, once: true })
    return () => {
      cancelAnimationFrame(firstFrame)
      cancelAnimationFrame(nextFrame)
      window.clearTimeout(fallback)
      window.removeEventListener('wheel', reveal)
      window.removeEventListener('touchmove', reveal)
    }
  }, [catalogMounted, catalog.isLoading, catalog.meta.data])

  useEffect(() => { if (restaurantSlug) activateRestaurant(restaurantSlug, 'store'); setSelection(null); setShowHours(false) }, [restaurantSlug, activateRestaurant])
  useEffect(() => {
    if (pendingSearchNavigation.current === urlQuery) {
      pendingSearchNavigation.current = null
      return
    }
    pendingSearchNavigation.current = null
    searchEdited.current = false
    setSearch(urlQuery)
  }, [urlQuery])
  useEffect(() => {
    if (productId) return
    if (!categoryParam || urlCategory) return
    const next = new URLSearchParams(params)
    next.delete('category')
    setParams(next, { replace: true })
  }, [categoryParam, params, productId, setParams, urlCategory])
  useEffect(() => {
    if (productId || !searchEdited.current || debouncedSearch !== search || debouncedSearch === urlQuery) return
    const next = new URLSearchParams(params)
    next.delete('ver')
    if (debouncedSearch.trim()) next.set('q', debouncedSearch.trim()); else next.delete('q')
    searchEdited.current = false
    pendingSearchNavigation.current = debouncedSearch.trim()
    setParams(next, { replace: true })
  }, [debouncedSearch, params, productId, search, setParams, urlQuery])
  useEffect(() => {
    if (productId || !categoryIsInvalid) return
    const next = new URLSearchParams(params)
    next.delete('category')
    setParams(next, { replace: true })
  }, [categoryIsInvalid, params, productId, setParams])
  useEffect(() => {
    const groups = [...catalog.groups, ...offers.groups, ...featured.groups]
    if (catalog.meta.data && cart.restaurantSlug === restaurantSlug && cart.channel === 'store') reconcileProducts(groups.flatMap(group => group.variants), new Date(storeNowMs))
  }, [catalog.groups, catalog.meta.data, cart.restaurantSlug, cart.channel, featured.groups, offers.groups, restaurantSlug, reconcileProducts, storeNowMs])
  useLayoutEffect(() => {
    // Keep the requested grid in place as late shelves arrive above it.
    // Adjust only the newly inserted height, preserving user focus and scroll.
    const anchor = pendingShelfAnchor.current
    if (anchor && anchor.key === location.key && productsRef.current) {
      const top = productsRef.current.getBoundingClientRect().top + window.scrollY
      const delta = top - anchor.top
      if (delta && (window.scrollY > 0 || document.activeElement === productsRef.current)) window.scrollBy({ top: delta, behavior: 'instant' })
      pendingShelfAnchor.current = shelvesReady ? null : { key: location.key, top }
      return
    }
    if (scrolledLocation.current === location.key) return
    pendingShelfAnchor.current = null
    if (productId) {
      scrolledLocation.current = location.key
      requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'instant' }))
      return
    }
    if (!catalogReady) return
    const state = location.state as { restoreScrollY?: number; restoreCatalogScroll?: boolean } | null
    let stored: number | null = null
    try {
      const value = sessionStorage.getItem(`mozzi:store-scroll:${restaurantSlug ?? ''}:${location.pathname}${location.search}`)
      stored = value === null ? null : Number(value)
    } catch { /* Scrolling still works when storage is unavailable. */ }
    const target = typeof state?.restoreScrollY === 'number' ? state.restoreScrollY : stored
    const returning = state?.restoreCatalogScroll || (navigationType === 'POP' && location.key !== 'default')
    if (productsRequested && !(returning && target !== null && Number.isFinite(target))) {
      if (!productsRef.current) return
      productsRef.current.focus({ preventScroll: true })
      productsRef.current.scrollIntoView({ block: 'start', behavior: 'instant' })
      if (!shelvesReady) {
        pendingShelfAnchor.current = { key: location.key, top: productsRef.current.getBoundingClientRect().top + window.scrollY }
      }
    } else if (target !== null && Number.isFinite(target)) {
      window.scrollTo({ top: target, behavior: 'instant' })
    }
    scrolledLocation.current = location.key
  }, [catalogReady, location.key, location.pathname, location.search, location.state, navigationType, productId, productsRequested, restaurantSlug, shelvesReady, offers.groups.length, featured.groups.length])

  if (categoryIsInvalid || catalog.isLoading || (productId && groupQuery.isLoading)) return <LoadingScreen label="Preparando la tienda…" />
  if (!catalog.meta.data) return <main className="page-shell py-16"><ErrorPanel title="Tienda no disponible">No encontramos una tienda publicada con esta dirección.<button className="button-secondary mt-4" onClick={() => void catalog.meta.refetch()}>Reintentar</button></ErrorPanel></main>

  const { restaurant, categories } = catalog.meta.data
  const categoryIcons = catalog.pages.data?.pages[0]?.categoryIcons ?? {}
  const detailGroup = productId ? groupQuery.data?.group : null
  const phrase = debouncedSearch.trim()
  const visibleGroups = catalog.groups.slice(0, visibleCount)
  const hasFilters = Boolean(search || urlCategory || section !== 'all')
  const cover = responsiveAssetUrls(restaurant.coverPath)
  const logo = responsiveAssetUrls(restaurant.logoPath)
  const money = (amount: number) => formatMoney(amount, restaurant.currencyCode, restaurant.locale)
  const acceptsOrders = restaurant.acceptsOrders ?? restaurant.isOpen
  const recovery = readPaymentRecovery(restaurant.slug)
  const limits = orderLimitsFor(restaurant.maxOrderUnits)
  const isCurrentCart = cart.channel === 'store' && cart.restaurantSlug === restaurant.slug
  const itemCount = isCurrentCart ? cart.itemCount : 0
  const storePath = commercePath(restaurant.slug, 'store')
  const saveToList = account?.listEnabled ? (line: CartLine) => {
    setSelection(null)
    void navigate(storePath + '/mi-lista', { state: { item: { ...line, notes: '' }, store: restaurant.slug } })
  } : undefined
  const productsParams = new URLSearchParams(params)
  productsParams.set('ver', 'productos')
  const currentPath = `${location.pathname}${location.search}`
  const detailState = { from: currentPath }
  const detailNavigation = location.state as { from?: string; selectedProductId?: string } | null
  const sharedVariant = params.get('variante') ?? ''
  const backPath = detailNavigation?.from ?? `${storePath}${location.search}`
  const hasMoreProducts = visibleCount < catalog.groups.length || catalog.pages.hasNextPage
  const landing = !productId && !hasFilters
  const heroVisible = !productId && !urlCategory && section === 'all'
  const searchPending = !catalog.refreshError && (search.trim() !== debouncedSearch.trim() || catalog.isUpdating)
  const showingPrevious = Boolean(catalog.isShowingPreviousResults)
  const catalogUnavailable = Boolean(!catalog.pages.data && catalog.refreshError)
  const activeCategory = categories.find(category => category.id === urlCategory)
  const catalogTitle = phrase ? `Resultados para “${phrase}”` : section === 'offers' ? 'Todas las ofertas' : section === 'featured' ? 'Productos destacados' : activeCategory?.name ?? 'Todos los productos'

  function updateParams(changes: { q?: string; category?: string; section?: PublicStoreCatalogSection }) {
    const next = new URLSearchParams(params)
    next.delete('ver')
    for (const [key, value] of Object.entries(changes)) { if (!value || value === 'all' && key === 'section') next.delete(key); else next.set(key, value) }
    setParams(next)
  }
  function editSearch(value: string) { searchEdited.current = true; setSearch(value) }
  function clearFilters() { searchEdited.current = false; setSearch(''); setParams(new URLSearchParams(), { replace: true }) }
  function addLine(line: CartLine, name: string) { cart.addLine(line); setSelection(null); setAnnouncement(`${name} se agregó al carrito.`) }
  function rememberScroll() {
    try { sessionStorage.setItem(`mozzi:store-scroll:${restaurant.slug}:${currentPath}`, String(window.scrollY)) } catch { /* Navigation remains usable without storage. */ }
  }
  function loadMoreProducts() {
    if (visibleCount < catalog.groups.length) { setVisibleState({ key: filterKey, count: Math.min(catalog.groups.length, visibleCount + 12) }); return }
    setVisibleState({ key: filterKey, count: visibleCount + 24 }); if (catalog.pages.hasNextPage) void catalog.pages.fetchNextPage()
  }

  return <StoreServerTimeContext.Provider value={storeNow}><div className={`public-store ${itemCount > 0 ? 'has-cart-dock' : ''}`} onPointerDownCapture={() => { if (!catalogMounted) setCatalogMounted(true) }} onKeyDownCapture={() => { if (!catalogMounted) setCatalogMounted(true) }} style={{ '--brand': restaurant.primaryColor, '--brand-secondary': restaurant.secondaryColor } as CSSProperties}>
    <a href="#store-catalog" className="store-skip-link">Ir a los productos</a><p className="sr-only" role="status" aria-live="polite">{announcement}</p>
    {isCurrentCart && cart.storageWarning && <CartStorageWarning />}
    <header className={`store-header ${heroVisible ? 'store-header-landing' : 'store-header-compact'}`}><div className="page-shell">
      <div className="store-topbar"><Link to={storePath} className="store-identity"><span className="store-logo">{logo.src ? <img src={logo.src} srcSet={logo.srcSet} sizes="64px" decoding="async" alt="" /> : <Store aria-hidden />}</span><div className="min-w-0"><span className="store-eyebrow">Tienda online</span><span className="store-brand-name">{restaurant.tradeName}</span></div></Link>
        {account?.enabled && <nav className="store-account-nav" aria-label="Mi cuenta">
          {account.listEnabled && <Link to={storePath + '/mi-lista'}>Mi lista</Link>}
          <Link to={storePath + '/mis-pedidos'}>Mis pedidos</Link>
        </nav>}
        <Link to={commercePath(restaurant.slug, 'store', '/carrito')} className="store-cart-link" aria-label={`Ver carrito, ${itemCount} productos`}><ShoppingBag aria-hidden /><span className="hidden sm:inline">Carrito</span><span className="store-cart-count">{itemCount}</span></Link></div>
      {heroVisible ? <section className={`store-hero ${cover.src ? 'has-cover' : 'has-brand-fallback'} ${coverPortrait ? 'has-portrait-cover' : ''}`} aria-labelledby="store-title">{cover.src ? <div className="store-hero-media"><img className="store-hero-image" src={cover.src} srcSet={cover.srcSet} sizes="(min-width: 1160px) 1128px, calc(100vw - 2rem)" decoding="async" fetchPriority="high" alt="" onLoad={event => setCoverPortrait(event.currentTarget.naturalHeight > event.currentTarget.naturalWidth * 1.15)} /></div> : null}<div className="store-hero-panel"><div className="store-hero-copy"><h1 id="store-title">{restaurant.tradeName}</h1>{restaurant.description ? <p className="store-description">{restaurant.description}</p> : null}</div><div className="store-hero-information"><div className="store-attention"><span className={`store-order-status ${acceptsOrders ? 'is-available' : 'is-paused'}`}><span aria-hidden />{acceptsOrders ? 'Recibimos pedidos' : 'Pedidos pausados'}</span><button className="store-hours" onClick={() => setShowHours(true)}><Clock3 aria-hidden />{restaurant.isOpen ? 'Abierto ahora' : 'Ver horarios'}</button></div><div className="store-hero-footer"><div className="store-fulfillment">{restaurant.pickupEnabled ? <span><Store aria-hidden /><span>Retiro{restaurant.address ? <small>{restaurant.address}</small> : null}</span></span> : null}{restaurant.deliveryEnabled ? <span><Truck aria-hidden /><span>Envíos locales</span></span> : null}</div><Link className="store-hero-cta" to={{ pathname: storePath, search: productsParams.toString() }}>Explorar productos<ArrowRight aria-hidden /></Link></div></div></div></section> : null}
    </div></header>

    <main id="store-catalog" className={`page-shell store-main ${productId ? 'store-main-detail' : hasFilters ? 'store-main-filtered' : ''} ${landing && categories.length > 0 && categories.every(category => !category.imagePath) ? 'store-main-category-labels' : ''}`} tabIndex={-1} aria-busy={!catalogMounted} style={catalogMounted ? undefined : { minHeight: '100vh' }}>
      {catalogMounted ? <>
      <div className="store-order-guidance">
        {restaurant.minimumOrderCents > 0 ? <p>Mínimo de compra <strong>{money(restaurant.minimumOrderCents)}</strong></p> : null}
        <p>{describeOrderLimits(limits)} Podés reducir cantidades o quitar renglones desde el carrito.</p>
        <p className="store-order-limit-alert" role="status">{isCurrentCart && itemCount > limits.maxUnits ? 'El carrito supera el límite del pedido. Ajustalo para continuar.' : ''}</p>
      </div>
      {landing ? <Suspense fallback={null}><ActiveCampaignBanners slug={restaurant.slug} channel="store" /></Suspense> : null}
      {!productId && recovery ? <Link className="store-recovery" to={commercePath(restaurant.slug, 'store', '/pago')}><span className="store-recovery-icon"><ShoppingBag aria-hidden /></span><span><strong>Consultar mi última compra</strong><span>Revisá el estado del pedido y del pago.</span></span><ArrowRight aria-hidden /></Link> : null}
      {productId && catalog.isUpdating ? <p className="store-update-status" role="status">Actualizando productos y precios…</p> : null}{catalog.refreshError && catalog.pages.data ? <p className="store-update-status is-error" role="status">No pudimos actualizar ahora. Mostramos la última versión disponible.</p> : null}
      {productId ? detailGroup ? <section aria-labelledby="store-product-title"><Link className="store-back" to={backPath} state={{ restoreCatalogScroll: true }}><ArrowLeft aria-hidden />Volver a productos</Link><StoreProductConfigurator onSaveToList={saveToList} group={detailGroup} categoryName={categories.find(category => category.id === detailGroup.categoryId)?.name} restaurant={restaurant} acceptsOrders={acceptsOrders} initialProductId={UUID.test(sharedVariant) ? sharedVariant : detailNavigation?.selectedProductId} onAdd={line => addLine(line, line.productName)} />{restaurant.pickupEnabled || restaurant.deliveryEnabled ? <div className="store-detail-delivery"><h2>Formas de entrega</h2><div>{restaurant.pickupEnabled ? <span><Store aria-hidden /><span><strong>Retiro en el local</strong>{restaurant.address ? <small>{restaurant.address}</small> : null}</span></span> : null}{restaurant.deliveryEnabled ? <span><Truck aria-hidden /><span><strong>Envíos locales</strong><small>Elegís la zona y ves el costo al finalizar.</small></span></span> : null}</div></div> : null}</section> : <ErrorPanel title="Producto no disponible" headingLevel={1}>Este producto ya no está en el catálogo. <Link className="underline" to={backPath} state={{ restoreCatalogScroll: true }}>Volver a la tienda</Link></ErrorPanel> : <>
        <section className="store-discovery" aria-label="Buscar en la tienda"><label className="store-search"><span className="sr-only">Buscar productos</span><Search aria-hidden /><input placeholder="¿Qué estás buscando?" value={search} onChange={event => editSearch(event.target.value)} /></label>{search ? <button className="store-clear-search" aria-label="Limpiar búsqueda" onClick={() => editSearch('')}><X aria-hidden /></button> : null}</section>
        {landing && categories.length ? <section className="store-category-showcase" aria-labelledby="store-category-title"><div className="store-section-heading"><div><h2 id="store-category-title">Comprá por categoría</h2></div></div><div className="store-category-track">{categories.map(category => { const image = responsiveAssetUrls(category.imagePath); return <button type="button" key={category.id} onClick={() => updateParams({ category: category.id })}><span className={`store-category-image ${image.src ? '' : 'is-icon'}`}>{image.src ? <img src={image.src} srcSet={image.srcSet} sizes="96px" loading="lazy" decoding="async" alt="" /> : <Suspense fallback={null}><CategoryIconGraphic name={category.name} iconKey={categoryIcons[category.id] ?? null} /></Suspense>}</span><strong>{category.name}</strong></button> })}</div></section> : null}
        {landing ? <><ProductShelf id="store-offers-title" title="Ofertas para aprovechar" section="offers" groups={offers.groups} restaurant={restaurant} acceptsOrders={acceptsOrders} detailState={detailState} onOpen={rememberScroll} onSection={value => updateParams({ section: value })} onConfigure={setSelection} onAdd={addLine} /><ProductShelf id="store-featured-title" title="Productos destacados" section="featured" groups={featured.groups} restaurant={restaurant} acceptsOrders={acceptsOrders} detailState={detailState} onOpen={rememberScroll} onSection={value => updateParams({ section: value })} onConfigure={setSelection} onAdd={addLine} /></> : null}
        <section ref={productsRef} id="store-products" tabIndex={-1} className="store-products-section" aria-labelledby="store-products-title"><div className="store-catalog-heading"><div className="store-catalog-title">{activeCategory && !phrase ? <span className="store-catalog-icon"><Suspense fallback={null}><CategoryIconGraphic name={activeCategory.name} iconKey={categoryIcons[activeCategory.id] ?? null} /></Suspense></span> : null}<div><h2 id="store-products-title">{catalogTitle}</h2>{activeCategory?.description ? <p className="store-catalog-description">{activeCategory.description}</p> : null}</div></div><p className="store-result-count" role="status" aria-live="polite">{catalogUnavailable ? 'Catálogo no disponible' : searchPending ? <><LoaderCircle className="store-search-spinner" aria-hidden />Actualizando productos…</> : showingPrevious ? 'Mostramos los resultados anteriores' : <>Mostrando {visibleGroups.length} {visibleGroups.length === 1 ? 'producto' : 'productos'}</>}</p></div><div className="store-catalog-controls">{categories.length ? <StoreCategoryFilters categories={categories} selectedId={urlCategory} onSelect={category => updateParams({ category })} /> : null}{hasFilters ? <div className="store-active-filters"><p>{section === 'offers' ? 'Ofertas' : section === 'featured' ? 'Destacados' : urlCategory ? categories.find(category => category.id === urlCategory)?.name : 'Todos los productos'}{phrase ? <> · “{phrase}”</> : null}</p><button onClick={clearFilters}>Limpiar filtros<X aria-hidden /></button></div> : null}</div>
          {visibleGroups.length ? <><div className={`store-grid ${visibleGroups.length === 1 ? 'is-single' : ''} ${showingPrevious ? 'is-updating' : ''}`} aria-busy={searchPending}>{visibleGroups.map(group => <ProductCard key={group.id} group={group} section={section} restaurant={restaurant} acceptsOrders={acceptsOrders} detailState={detailState} onOpen={rememberScroll} onConfigure={setSelection} onAdd={addLine} />)}</div>{hasMoreProducts && !searchPending && !showingPrevious ? <div className="store-load-more"><button type="button" className="button-secondary" disabled={catalog.pages.isFetchingNextPage} onClick={loadMoreProducts}>{catalog.pages.isFetchingNextPage ? 'Cargando…' : 'Ver más productos'}</button></div> : null}</> : catalogUnavailable ? <ErrorPanel title="No pudimos cargar los productos" action={<button type="button" className="button-secondary" onClick={() => void catalog.pages.refetch()}>Reintentar</button>}>Revisá tu conexión e intentá nuevamente.</ErrorPanel> : searchPending ? <div className="store-results-loading" role="status"><LoaderCircle className="store-search-spinner" aria-hidden /><span>Buscando productos…</span></div> : <section className="store-empty" aria-labelledby="store-empty-title"><span className="store-empty-icon">{hasFilters ? <Search aria-hidden /> : <Package aria-hidden />}</span><h3 id="store-empty-title">{hasFilters ? 'No encontramos productos' : 'El catálogo está en preparación'}</h3><p>{phrase ? 'Probá con menos palabras, con la marca o con el código del producto.' : hasFilters ? 'Probá con otra categoría o limpiá los filtros.' : 'Este comercio todavía no tiene productos publicados.'}</p>{hasFilters ? <div className="flex flex-wrap justify-center gap-2">{phrase && (urlCategory || section !== 'all') ? <button type="button" className="button-secondary" onClick={() => editSearch('')}>Borrar búsqueda</button> : null}<button type="button" className="button-secondary" onClick={clearFilters}>Ver todos los productos<ArrowRight aria-hidden /></button></div> : null}</section>}
        </section>
      </>}
      </> : null}
    </main>
    {itemCount > 0 ? <div className="store-cart-dock"><Link to={commercePath(restaurant.slug, 'store', '/carrito')}><span><ShoppingBag aria-hidden />Ver carrito · {itemCount}</span><span>{cart.amountInvalid ? 'Revisá el importe' : money(cart.subtotalCents)}<ArrowRight aria-hidden /></span></Link></div> : null}
    {selection ? <Suspense fallback={<p role="status" className="fixed inset-x-0 bottom-4 z-50 mx-auto w-fit rounded-lg bg-white px-4 py-2 text-sm shadow-lg">Cargando opciones del producto…</p>}>
      <ProductDialog maxQuantity={limits.maxUnits} onSaveToList={saveToList} product={selection.product} variants={selection.variants} restaurant={restaurant} now={storeNow} onClose={() => setSelection(null)} onAdd={line => addLine(line, line.productName)} />
    </Suspense> : null}
    {showHours ? <Suspense fallback={<p role="status">Cargando horarios…</p>}>
      <RestaurantHoursDialog restaurantName={restaurant.tradeName} timeZone={restaurant.timezone} locale={restaurant.locale} businessHours={catalog.meta.data.businessHours} specialHours={catalog.meta.data.specialHours} onClose={() => setShowHours(false)} />
    </Suspense> : null}
  </div></StoreServerTimeContext.Provider>
}
