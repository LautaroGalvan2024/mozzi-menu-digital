import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, ShoppingBag } from 'lucide-react'
import { Activity, lazy, Suspense, useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router'
import { LoadingScreen } from '../../components/Feedback'
import { commercePath } from '../../lib/commerce-channel'
import { responsiveAssetUrls } from '../../lib/images/responsive'
import type { CartLine } from '../../types/domain'
import { useCart } from '../cart/CartProvider'
import { publicCatalogMetaQueryOptions } from '../public-menu/usePublicCatalog'
import { AccountAccess } from './AccountAccess'
import { useStoreAccount } from './StoreAccount'
import { historyRequest } from './api'
import '../store/store-theme.css'
import './account-page.css'

const OrderHistory = lazy(() => import('./OrderHistory'))
const List = lazy(() => import('../replenishment/ReplenishmentPage').then(module => ({ default: module.ReplenishmentPage })))

export function MyListPage() {
  return <AccountPage showList />
}

export function AccountPage({ showList = false }: { showList?: boolean }) {
  const { restaurantSlug: slug = '' } = useParams()
  const account = useStoreAccount()
  const { activateRestaurant, itemCount, restaurantSlug: current, channel } = useCart()
  const enabled = account?.enabled === true
  const store = commercePath(slug, 'store')
  const session = account?.session
  const onError = account?.onError
  const [owner, setOwner] = useState<string>()
  const location = useLocation()
  const navigate = useNavigate()
  const [initialItem, setInitialItem] = useState<CartLine | undefined>(() =>
    showList && location.state?.store === slug ? location.state.item : undefined)
  const consumeInitialItem = useCallback(() => setInitialItem(undefined), [])
  const meta = useQuery({
    ...publicCatalogMetaQueryOptions(slug, 'store'),
    enabled: showList && account?.listEnabled === true,
    refetchOnMount: 'always',
  })
  useEffect(() => {
    if (initialItem && location.state?.item) void navigate(location.pathname, { replace: true, state: null })
  }, [initialItem, location.pathname, location.state, navigate])
  useEffect(() => {
    if (enabled) activateRestaurant(slug, 'store')
  }, [activateRestaurant, enabled, slug])
  useEffect(() => {
    if (session) setOwner(session.profile.id)
    else if (!account?.expired) setOwner(undefined)
  }, [account?.expired, session])
  const request = useMemo(() => historyRequest(slug, session?.sessionToken ?? '', onError ?? (() => {})), [slug, session?.sessionToken, onError])

  const loading = <LoadingScreen label="Cargando la tienda…" />
  if (account?.checking || account?.restoring || (showList && account?.listChecking)) return loading
  const retry = account?.restoreFailed ? account.retryRestore
    : showList && account?.listFailed ? account.retryList
    : showList && meta.isError && !meta.data ? meta.refetch : null
  if (retry) return <main className="page-shell py-16">
    <p role="alert">No pudimos recuperar {account?.restoreFailed ? 'tu sesión' : 'la tienda'}. Conservamos tu carrito.</p>
    <button type="button" className="button-primary my-4" onClick={() => void retry()}>Reintentar</button>
    <Link className="ml-4 underline" to={store}>Volver a la tienda</Link>
  </main>
  if (!enabled || (showList && !account.listEnabled)) return <Navigate to={store} replace />
  const restaurant = showList ? meta.data?.restaurant : undefined
  if (showList && (!restaurant || restaurant.slug !== slug)) return loading
  const logo = restaurant && responsiveAssetUrls(restaurant.logoPath)
  const count = current === slug && channel === 'store' ? itemCount : 0
  const signOut = () => {
    consumeInitialItem()
    account.signOut()
  }
  return <div className={showList ? 'public-store buyer-list' : undefined}
    style={restaurant ? { '--brand': restaurant.primaryColor, '--brand-secondary': restaurant.secondaryColor } as CSSProperties : undefined}>
    <main className={showList ? 'page-shell py-4' : 'mx-auto min-h-screen max-w-3xl px-4 py-5 text-stone-900 sm:px-7'}>
      {restaurant && <div className="buyer-list-heading">
        <Link to={store} className="buyer-list-identity">
          {logo?.src && <img src={logo.src} srcSet={logo.srcSet} width="44" height="44" alt="" />}
          {restaurant.tradeName}
        </Link>
        {session && <button type="button" onClick={signOut}>Cerrar sesión</button>}
      </div>}
      <nav className="buyer-links" aria-label="Compras">
        <Link to={store}><ArrowLeft size={18} aria-hidden />Volver a la tienda</Link>
        {account.listEnabled && <Link to={store + (showList ? '/mis-pedidos' : '/mi-lista')}>{showList ? 'Mis pedidos' : 'Mi lista'}</Link>}
        <Link to={store + '/carrito'}><ShoppingBag size={17} aria-hidden />Carrito ({count})</Link>
      </nav>
      {!showList && <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="font-display text-3xl font-bold tracking-tight">Mis pedidos</h1>
          {session && <p className="mt-1 text-sm text-stone-600 wrap-anywhere">{session.profile.firstName} {session.profile.lastName} · {session.profile.email}</p>}
        </div>
        {session && <button type="button" className="min-h-11 text-sm font-semibold underline underline-offset-4" onClick={signOut}>Cerrar sesión</button>}
      </div>}
      {!session && <section className="form-card buyer-access mx-auto max-w-md">
        {showList && <h1 className="mb-3 text-2xl font-bold">Entrá a tu lista</h1>}
        <p className="mb-5 text-sm text-stone-600" role="status">{account.expired
          ? 'Tu sesión venció. Volvé a ingresar para continuar. Conservamos tu carrito.'
          : showList ? 'Recibí un código por correo para abrir tu lista en esta tienda. Tu carrito sigue acá.'
            : 'Ingresá sin contraseña para ver tus compras y volver a pedir en esta tienda.'}</p>
        <AccountAccess />
        {showList && <Link to={store} className="mt-3 flex min-h-11 items-center justify-center text-sm font-semibold underline">Seguir comprando sin cuenta</Link>}
      </section>}
      {(session || (owner && account.expired)) && <Activity mode={session ? 'visible' : 'hidden'}>
        <Suspense fallback={loading}>
          {restaurant ? <List key={session?.profile.id ?? owner} slug={slug} restaurant={restaurant} request={request}
            {...(initialItem ? { initialItem } : {})} onConsumeInitialItem={consumeInitialItem} />
            : <OrderHistory key={session?.profile.id ?? owner} slug={slug} request={request} />}
        </Suspense>
      </Activity>}
    </main>
  </div>
}
