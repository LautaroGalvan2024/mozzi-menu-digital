import { lazy, Suspense, useState } from 'react'
import { BookmarkCheck } from 'lucide-react'
import { useStoreAccount } from './StoreAccount'

const Access = lazy(() => import('./AccountAccess').then(module => ({ default: module.AccountAccess })))

export function CheckoutAccount({ guest, onGuest, locked, sending = false }: {
  sending?: boolean
  guest: boolean
  onGuest: (guest: boolean) => void
  locked: boolean
}) {
  const account = useStoreAccount()
  const [login, setLogin] = useState(false)
  if (account?.restoreFailed && !guest) return <section className="form-card mt-5">
    <p role="status">No pudimos recuperar tu sesión. Conservamos tu carrito.</p>
    <button type="button" className="min-h-11 text-sm font-semibold underline" onClick={account.retryRestore}>Reintentar</button>
    <button type="button" className="ml-3 min-h-11 text-sm underline" onClick={() => onGuest(true)}>Continuar como invitado</button>
  </section>
  if (!account?.enabled) return null
  if (account.restoring && !guest) return <p className="mt-5 text-sm" role="status">Recuperando tu sesión…</p>
  const customer = account.session?.profile
  const canLogIn = !sending && (!locked || (account.expired && !guest))
  return <section className="form-card mt-5" aria-label="Cuenta para esta compra">
    {customer ? <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="inline-flex items-center gap-2 text-sm font-semibold"><BookmarkCheck size={18} aria-hidden />
        {guest ? 'Esta compra no se guardará automáticamente.' : 'Se guardará en Mis pedidos de ' + customer.firstName + '.'}
      </span>
      <label className="check-field min-h-11"><input type="checkbox" checked={guest} disabled={locked} onChange={event => onGuest(event.target.checked)} />Comprar como invitado</label>
    </div> : <>
      {account.expired && !guest && <p role="status" className="text-sm">Tu sesión venció. Ingresá para guardar la compra o continuá como invitado. Conservamos tu carrito.</p>}
      {login && canLogIn ? <Suspense fallback={<p role="status">Cargando…</p>}>
        <Access onReady={async () => { setLogin(false); onGuest(false) }} />
      </Suspense> : <button type="button" disabled={!canLogIn} className="min-h-11 text-sm font-semibold underline" onClick={() => setLogin(true)}>Ingresar con mi correo</button>}
      {!locked && (login || (account.expired && !guest)) && <button type="button" className="ml-3 min-h-11 text-sm underline" onClick={() => { setLogin(false); onGuest(true) }}>Continuar como invitado</button>}
    </>}
  </section>
}
