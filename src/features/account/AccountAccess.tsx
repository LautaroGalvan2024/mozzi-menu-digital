import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { z } from 'zod'
import { ArrowRight, Mail } from 'lucide-react'
import { accountCall, AccountError, emailSchema, identitySchema, problem, proofSchema, sessionSchema, type CustomerSession, type OrderProof } from './client'
import { useStoreAccount } from './StoreAccount'

const sentSchema = z.object({ sent: z.literal(true) })

export function AccountAccess({ proof, onReady }: {
  proof?: OrderProof
  onReady?: (session: CustomerSession) => Promise<void>
}) {
  const account = useStoreAccount()!
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const [verified, setVerified] = useState<CustomerSession | null>(null)
  const [first, setFirst] = useState('')
  const [last, setLast] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [retryAt, setRetryAt] = useState(0)
  const [remaining, setRemaining] = useState(0)
  // Leaving the form cancels login, even if verification or profile creation is in flight.
  const active = useRef(false)
  useLayoutEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])
  useEffect(() => {
    if (!sent || verified || retryAt <= Date.now()) return
    const id = window.setInterval(() => {
      const seconds = Math.max(0, Math.ceil((retryAt - Date.now()) / 1000))
      setRemaining(seconds)
      if (!seconds) window.clearInterval(id)
    }, 1000)
    return () => window.clearInterval(id)
  }, [sent, verified, retryAt])
  const destination = { ...proof, email: email.trim().toLowerCase() }

  async function complete(session: CustomerSession) {
    if (!active.current) return
    account.establish(session)
    if (onReady) await onReady(session)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (verified) {
        const firstName = first.trim()
        const lastName = last.trim()
        if (!firstName || !lastName || firstName.length + lastName.length > 119) {
          setError('Revisá tu nombre y apellido. Juntos pueden tener hasta 120 caracteres.')
          return
        }
        const { profile } = await accountCall(account.slug, { action: 'profile', firstName, lastName }, identitySchema, verified.sessionToken)
        await complete({ ...verified, profile })
      } else if (!sent) {
        await send()
      } else {
        const login = await accountCall(account.slug, { action: 'verify', ...destination, code }, sessionSchema)
        if (!active.current) return
        setCode('')
        if (login.profile.firstName && login.profile.lastName) {
          await complete(login)
          return
        }
        setVerified(login)
        // The order name is available only with both a verified session and the original proof.
        const info = proof ? await accountCall(account.slug, { action: 'proof', ...proof }, proofSchema, login.sessionToken) : null
        const [given, ...family] = info?.customerName?.trim().split(/\s+/) ?? []
        setFirst(login.profile.firstName || given || '')
        setLast(login.profile.lastName || family.join(' '))
      }
    } catch (failure) {
      if (!active.current) return
      if (failure instanceof AccountError && failure.code === 'STORE_SESSION_INVALID') {
        setVerified(null)
        setSent(false)
      }
      account.onError(failure)
      setError(problem(failure))
    } finally {
      setBusy(false)
    }
  }

  async function send() {
    if (!emailSchema.safeParse(destination.email).success) {
      setError('Ingresá un correo electrónico válido.')
      return
    }
    if (Date.now() < retryAt) {
      setError('Esperá unos segundos antes de pedir otro código.')
      return
    }
    await accountCall(account.slug, { action: 'send', ...destination }, sentSchema)
    setCode('')
    setSent(true)
    setRetryAt(Date.now() + 60_000)
    setRemaining(60)
  }

  return <form onSubmit={submit} className="space-y-4 text-left" aria-label="Ingresar con correo electrónico">
    <div className="flex items-center gap-2 text-base font-bold">
      <Mail aria-hidden size={19} />
      {verified ? 'Confirmá tus datos' : sent ? 'Ingresá el código' : 'Verificá tu correo'}
    </div>
    <fieldset className="grid min-w-0 gap-3" disabled={busy}>
      {verified ? <>
        <label className="field"><span>Nombre</span><input required autoComplete="given-name" maxLength={60} value={first} onChange={event => setFirst(event.target.value)} /></label>
        <label className="field"><span>Apellido</span><input required autoComplete="family-name" maxLength={60} value={last} onChange={event => setLast(event.target.value)} /></label>
      </> : sent ? <>
        <p className="wrap-anywhere text-sm text-stone-600" role="status">Te enviamos un código de 6 cifras a <strong>{destination.email}</strong>. Vence en 10 minutos.</p>
        <label className="field"><span>Código de verificación</span>
          <input required autoComplete="one-time-code" inputMode="numeric" maxLength={6} pattern="[0-9]{6}" value={code} onChange={event => setCode(event.target.value.replace(/\D/g, ''))} />
        </label>
      </> : <>
        {proof && <p className="text-sm text-stone-600">Ingresá el correo de la cuenta donde querés guardar este pedido.</p>}
        <label className="field"><span>Correo electrónico</span>
          <input required type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} maxLength={254} value={email} onChange={event => setEmail(event.target.value)} />
        </label>
      </>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <button type="submit" className="button-primary min-h-12 w-full">{busy ? 'Un momento…' : verified ? 'Confirmar y continuar' : sent ? 'Verificar código' : 'Enviar código por correo'}<ArrowRight aria-hidden size={16} /></button>
      {sent && !verified && <div className="flex flex-wrap justify-between gap-x-3 text-sm font-semibold">
        <button type="button" className="min-h-11 underline" onClick={() => { setCode(''); setSent(false); setError(''); setRetryAt(0) }}>Cambiar correo</button>
        <button type="button" className="min-h-11 underline disabled:text-stone-500" disabled={remaining > 0} onClick={async () => {
          setError(''); setBusy(true)
          try { await send() } catch (failure) {
            if (!active.current) return
            account.onError(failure)
            setError(problem(failure))
          } finally { setBusy(false) }
        }}>{remaining ? 'Reenviar en ' + remaining + ' s' : 'Reenviar código'}</button>
      </div>}
    </fieldset>
  </form>
}
