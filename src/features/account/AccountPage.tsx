import { Activity, useEffect, useMemo, useState } from 'react'
import { ArrowLeft, ShoppingBag } from 'lucide-react'
import { Link, Navigate, useParams } from 'react-router'
import { LoadingScreen } from '../../components/Feedback'
import { commercePath } from '../../lib/commerce-channel'
import { useCart } from '../cart/CartProvider'
import { AccountAccess } from './AccountAccess'
import { useStoreAccount } from './StoreAccount'
import { historyRequest } from './api'
import OrderHistory from './OrderHistory'

export function AccountPage() {
  const { restaurantSlug = '' } = useParams()
  const account = useStoreAccount()
  const { activateRestaurant, itemCount, restaurantSlug: current, channel } = useCart()
  const enabled = account?.enabled === true
  const store = commercePath(restaurantSlug, 'store')
  const session = account?.session
  const onError = account?.onError
  const [owner, setOwner] = useState<string>()
  useEffect(() => {
    if (enabled) activateRestaurant(restaurantSlug, 'store')
  }, [activateRestaurant, enabled, restaurantSlug])
  useEffect(() => {
    if (session) setOwner(session.profile.id)
    else if (!account?.expired) setOwner(undefined)
  }, [account?.expired, session])
  const request = useMemo(() => historyRequest(restaurantSlug, session?.sessionToken ?? '', onError ?? (() => {})), [restaurantSlug, session?.sessionToken, onError])
  if (account?.checking || account?.restoring) return <LoadingScreen label="Cargando la tienda…" />
  if (account?.restoreFailed) return <main className="page-shell py-16">
    <p role="alert">No pudimos recuperar tu sesión. Conservamos tu carrito.</p>
    <button type="button" className="button-primary my-4" onClick={account.retryRestore}>Reintentar</button>
    <Link className="ml-4 underline" to={store}>Volver a la tienda</Link>
  </main>
  if (!enabled) return <Navigate to={store} replace />
  const count = current === restaurantSlug && channel === 'store' ? itemCount : 0
  return <main className="mx-auto min-h-screen max-w-3xl px-4 py-5 text-stone-900 sm:px-7">
    <nav className="mb-6 flex items-center justify-between gap-3" aria-label="Compras">
      <Link className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold" to={store}><ArrowLeft size={18} aria-hidden />Volver a la tienda</Link>
      <Link className="button-secondary min-h-11" to={store + '/carrito'}><ShoppingBag size={17} aria-hidden />Carrito ({count})</Link>
    </nav>
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="font-display text-3xl font-bold tracking-tight">Mis pedidos</h1>
        {session && <p className="mt-1 text-sm text-stone-600 wrap-anywhere">{session.profile.firstName} {session.profile.lastName} · {session.profile.email}</p>}
      </div>
      {session && <button type="button" className="min-h-11 text-sm font-semibold underline underline-offset-4" onClick={account.signOut}>Cerrar sesión</button>}
    </div>
    {!session && <section className="form-card mx-auto max-w-md">
      <p className="mb-5 text-sm text-stone-600" role="status">{account.expired ? 'Tu sesión venció. Volvé a ingresar para continuar. Conservamos tu carrito.' : 'Ingresá sin contraseña para ver tus compras y volver a pedir en esta tienda.'}</p>
      <AccountAccess />
    </section>}
    {(session || (owner && account.expired)) && <Activity mode={session ? 'visible' : 'hidden'}>
      <OrderHistory key={session?.profile.id ?? owner} slug={restaurantSlug} request={request} />
    </Activity>}
  </main>
}
