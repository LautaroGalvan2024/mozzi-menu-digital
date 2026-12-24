import { lazy, Suspense, useEffect, useState } from 'react'
import { Link } from 'react-router'
import { Bookmark, Check } from 'lucide-react'
import { commercePath } from '../../lib/commerce-channel'
import { AccountError, accountCall, problem, proofSchema, successSchema, type CustomerSession, type OrderProof } from './client'
import { useStoreAccount } from './StoreAccount'

const Access = lazy(() => import('./AccountAccess').then(module => ({ default: module.AccountAccess })))

export function SaveOrder(props: OrderProof) {
  const account = useStoreAccount()
  if (!account?.enabled || account.restoring || account.restoreFailed) return null
  return <SavePrompt key={props.actionId} {...props} />
}

function SavePrompt({ actionId, recoveryToken }: OrderProof) {
  const account = useStoreAccount()!
  const { session, slug, onError } = account
  const [proof, setProof] = useState<{ claimUntil: string; claimed: boolean }>()
  const [access, setAccess] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [expired, setExpired] = useState(false)
  const [saved, setSaved] = useState(false)
  useEffect(() => {
    let active = true
    void accountCall(slug, { action: 'proof', actionId, recoveryToken }, proofSchema)
      .then(info => { if (active) setProof(info) })
      .catch(failure => {
        if (!active) return
        onError(failure)
        if (failure instanceof AccountError && failure.code === 'STORE_ORDER_UNAVAILABLE') setExpired(true)
        else setError(problem(failure))
      })
    return () => { active = false }
  }, [slug, actionId, recoveryToken, attempt, onError])
  useEffect(() => {
    if (!proof) return
    const timer = setTimeout(() => setExpired(true), Math.max(0, Date.parse(proof.claimUntil) - Date.now()))
    return () => clearTimeout(timer)
  }, [proof])

  async function claim(login: CustomerSession) {
    setAccess(false)
    setBusy(true)
    setError('')
    try {
      await accountCall(slug, { action: 'claim', actionId, recoveryToken }, successSchema, login.sessionToken)
      setSaved(true)
      setAccess(false)
    } catch (failure) {
      account.onError(failure)
      if (failure instanceof AccountError && failure.code === 'STORE_ORDER_UNAVAILABLE') setExpired(true)
      if (failure instanceof AccountError && failure.code === 'STORE_SESSION_INVALID') setAccess(true)
      setError(problem(failure))
    } finally { setBusy(false) }
  }

  if (saved || proof?.claimed) return <div className="mt-4 flex flex-wrap items-center justify-center gap-2 text-sm" role="status">
    <Check aria-hidden size={16} /> Pedido guardado
    <Link className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4" to={commercePath(slug, 'store', '/mis-pedidos')}>Ver mis pedidos</Link>
  </div>
  if (expired) return <p className="mt-4 text-sm text-stone-600">Terminó el plazo para guardar esta compra.</p>
  if (!proof) return error ? <button type="button" className="button-secondary mt-4" onClick={() => { setAttempt(attempt + 1); setError('') }}>Reintentar acceso a Mis pedidos</button> : null
  return <section className="buyer-save-order mt-4 rounded-2xl border border-stone-200 bg-white p-4 text-center text-stone-900" aria-label="Guardar compra">
    {!access ? <button type="button" className="button-secondary min-h-12 w-full" disabled={busy} onClick={() => session ? void claim(session) : setAccess(true)}>
      <Bookmark size={17} aria-hidden />{busy ? 'Guardando…' : 'Guardar este pedido para la próxima'}
    </button> : <>
      <Suspense fallback={<p role="status">Cargando…</p>}>
        <Access proof={{ actionId, recoveryToken }} onReady={claim} />
      </Suspense>
      <button type="button" className="min-h-11 text-sm font-semibold underline" onClick={() => { setAccess(false); setError('') }}>Volver al pedido</button>
    </>}
    {error && <p className="form-error" role="alert">{error}</p>}
    <p className="mt-2 text-xs text-stone-600">Podés guardarlo hasta las {new Date(proof.claimUntil).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false })}.</p>
  </section>
}
