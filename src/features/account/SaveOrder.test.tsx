import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { commerceStorageKey } from '../../lib/commerce-channel'
import { CheckoutAccount } from './CheckoutAccount'
import { SaveOrder } from './SaveOrder'
import { StoreAccountProvider, useStoreAccount } from './StoreAccount'

const { invoke, enabled } = vi.hoisted(() => ({ invoke: vi.fn(), enabled: vi.fn() }))
vi.mock('../../lib/supabase/client', () => ({ supabase: { functions: { invoke } } }))
vi.mock('../public-menu/api', () => ({ fetchStoreAccountEnabled: enabled }))
vi.mock('../../lib/env', () => ({ env: { isSupabaseConfigured: true } }))

const slug = 'almacen'
const key = commerceStorageKey('account-v1', slug, 'store')
const proof = { actionId: '10000000-0000-4000-8000-000000000001', recoveryToken: 'r'.repeat(43) }
const profile = { id: '20000000-0000-4000-8000-000000000001', email: 'ana@example.com', firstName: 'Ana', lastName: 'Díaz' }
const session = { sessionToken: 's'.repeat(43), expiresAt: new Date(Date.now() + 60_000).toISOString() }
const offer = { claimUntil: new Date(Date.now() + 30 * 60_000).toISOString(), claimed: false }
const ok = (data: unknown) => ({ data, error: null })
const fail = (code: string) => ({ data: null, error: { context: Response.json({ error: { code } }, { status: 409 }) } })
const requests = () => invoke.mock.calls.map(([, options]) => options.body)

function SessionStatus() {
  const account = useStoreAccount()!
  if (account.checking || account.restoring) return null
  if (account.restoreFailed) return <CheckoutAccount locked={false} guest={false} onGuest={() => {}} />
  if (!account.enabled) return <p>Compra como invitado</p>
  if (account.expired) return <p>Sesión vencida</p>
  return account.session && <button onClick={account.signOut}>Salir</button>
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  render(<MemoryRouter><QueryClientProvider client={client}>
    <StoreAccountProvider slug={slug}>
      <SessionStatus />
      <SaveOrder {...proof} />
    </StoreAccountProvider>
  </QueryClientProvider></MemoryRouter>)
  return userEvent.setup()
}

const saveButton = () => screen.findByRole('button', { name: /Guardar este pedido/ })

describe('Guardar un pedido en la cuenta de la tienda', () => {
  beforeEach(() => {
    invoke.mockReset()
    enabled.mockReset().mockResolvedValue(true)
  })
  afterEach(() => { cleanup(); sessionStorage.clear() })

  it('verifica el correo antes de reutilizar los datos del pedido y pide solo lo que falta', async () => {
    invoke.mockResolvedValueOnce(ok(offer))
      .mockResolvedValueOnce(ok({ sent: true }))
      .mockResolvedValueOnce(fail('STORE_CODE_INVALID'))
      .mockResolvedValueOnce(ok({ ...session, profile: { ...profile, firstName: null, lastName: null } }))
      .mockResolvedValueOnce(ok({ ...offer, customerName: 'Ana' }))
      .mockResolvedValueOnce(ok({ profile }))
      .mockResolvedValueOnce(ok({ ok: true }))
    const user = mount()
    await user.click(await saveButton())
    const email = await screen.findByLabelText('Correo electrónico')
    expect(email).toHaveValue('')
    expect(requests()).toEqual([{ slug, action: 'proof', ...proof }])
    await user.type(email, profile.email.toUpperCase())
    await user.click(screen.getByRole('button', { name: 'Enviar código por correo' }))
    const code = await screen.findByLabelText('Código de verificación')
    expect(screen.getByRole('status')).toHaveTextContent(/6 cifras a ana@example\.com\. Vence en 10 minutos/)
    expect(screen.queryByLabelText('Nombre')).not.toBeInTheDocument()
    await user.type(code, '111111')
    await user.click(screen.getByRole('button', { name: 'Verificar código' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/código es incorrecto/)
    expect(sessionStorage.getItem(key)).toBeNull()
    await user.clear(code)
    await user.type(code, '246810')
    await user.click(screen.getByRole('button', { name: 'Verificar código' }))
    expect(await screen.findByLabelText('Nombre')).toHaveValue('Ana')
    expect(screen.getByLabelText('Apellido')).toHaveValue('')
    await user.type(screen.getByLabelText('Apellido'), 'Díaz')
    await user.click(screen.getByRole('button', { name: 'Confirmar y continuar' }))
    expect(await screen.findByRole('link', { name: 'Ver mis pedidos' })).toHaveAttribute('href', '/t/almacen/mis-pedidos')
    expect(requests()).toEqual([
      { action: 'proof', slug, ...proof },
      { action: 'send', slug, ...proof, email: profile.email },
      { action: 'verify', slug, ...proof, email: profile.email, code: '111111' },
      { action: 'verify', slug, ...proof, email: profile.email, code: '246810' },
      { action: 'proof', slug, ...proof, sessionToken: session.sessionToken },
      { action: 'profile', slug, firstName: 'Ana', lastName: 'Díaz', sessionToken: session.sessionToken },
      { action: 'claim', slug, ...proof, sessionToken: session.sessionToken },
    ])
    expect(JSON.parse(sessionStorage.getItem(key)!)).toEqual(session)
  })

  it('recupera la sesión y reintenta únicamente el mismo vínculo si falla la respuesta', async () => {
    sessionStorage.setItem(key, JSON.stringify(session))
    invoke.mockResolvedValueOnce(ok({ profile })).mockResolvedValueOnce(ok(offer))
      .mockRejectedValueOnce(new Error('Red interrumpida')).mockResolvedValueOnce(ok({ ok: true }))
      .mockResolvedValueOnce(ok({ ok: true }))
    const user = mount()
    await user.click(await saveButton())
    expect(await screen.findByRole('alert')).toHaveTextContent(/volvé a intentar/i)
    await user.click(await saveButton())
    expect(await screen.findByText('Pedido guardado')).toBeVisible()
    const claim = { slug, action: 'claim', ...proof, sessionToken: session.sessionToken }
    expect(requests().slice(-2)).toEqual([claim, claim])
    await user.click(screen.getByRole('button', { name: 'Salir' }))
    expect(sessionStorage.getItem(key)).toBeNull()
    await waitFor(() => expect(requests().at(-1)).toEqual({ slug, action: 'logout', sessionToken: session.sessionToken }))
  })

  it('si la compra ya quedó guardada al crearla, no solicita un segundo vínculo', async () => {
    invoke.mockResolvedValueOnce(ok({ ...offer, claimed: true }))
    mount()
    expect(await screen.findByText('Pedido guardado')).toBeVisible()
    expect(requests()).toEqual([{ slug, action: 'proof', ...proof }])
  })

  it('si el servidor rechaza una sesión restaurada al guardar, vuelve a verificar y retoma el mismo pedido', async () => {
    sessionStorage.setItem(key, JSON.stringify(session))
    const renewed = { ...session, sessionToken: 'n'.repeat(43) }
    invoke.mockResolvedValueOnce(ok({ profile })).mockResolvedValueOnce(ok(offer))
      .mockResolvedValueOnce(fail('STORE_SESSION_INVALID'))
      .mockResolvedValueOnce(ok({ sent: true }))
      .mockResolvedValueOnce(ok({ ...renewed, profile }))
      .mockResolvedValueOnce(ok({ ok: true }))
    const user = mount()
    await user.click(await saveButton())
    await user.type(await screen.findByLabelText('Correo electrónico'), profile.email)
    await user.click(screen.getByRole('button', { name: 'Enviar código por correo' }))
    expect(sessionStorage.getItem(key)).toBeNull()
    await user.type(await screen.findByLabelText('Código de verificación'), '246810')
    await user.click(screen.getByRole('button', { name: 'Verificar código' }))
    expect(await screen.findByText('Pedido guardado')).toBeVisible()
    expect(requests().filter(request => request.action === 'claim')).toEqual([
      { action: 'claim', slug, ...proof, sessionToken: session.sessionToken },
      { action: 'claim', slug, ...proof, sessionToken: renewed.sessionToken },
    ])
    expect(JSON.parse(sessionStorage.getItem(key)!)).toEqual(renewed)
  })

  it('descarta una sesión vencida y respeta el vencimiento original tras reintentar la consulta', async () => {
    sessionStorage.setItem(key, JSON.stringify({ ...session, expiresAt: new Date(0).toISOString() }))
    invoke.mockRejectedValueOnce(new Error('Red interrumpida')).mockResolvedValueOnce(fail('STORE_ORDER_UNAVAILABLE'))
    const user = mount()
    expect(await screen.findByText('Sesión vencida')).toBeVisible()
    await user.click(await screen.findByRole('button', { name: /Reintentar acceso/ }))
    expect(await screen.findByText(/Terminó el plazo/)).toBeVisible()
    expect(screen.queryByRole('button', { name: /Guardar este pedido/ })).not.toBeInTheDocument()
    expect(requests()).toEqual(Array(2).fill({ action: 'proof', slug, ...proof }))
    expect(sessionStorage.getItem(key)).toBeNull()
  })

  it.each(['flag', 'me'])('conserva el acceso ante un error de red en %s y permite reintentar sin otro código', async step => {
    sessionStorage.setItem(key, JSON.stringify(session))
    if (step === 'flag') enabled.mockRejectedValueOnce(new Error('Sin conexión'))
    else invoke.mockRejectedValueOnce(new Error('Sin conexión'))
    invoke.mockResolvedValueOnce(ok({ profile })).mockResolvedValueOnce(ok(offer))
    const user = mount()
    expect(await screen.findByRole('button', { name: 'Continuar como invitado' })).toBeVisible()
    expect(screen.queryByText('Compra como invitado')).not.toBeInTheDocument()
    expect(JSON.parse(sessionStorage.getItem(key)!)).toEqual(session)
    await user.click(screen.getByRole('button', { name: 'Reintentar' }))
    expect(await screen.findByRole('button', { name: 'Salir' })).toBeVisible()
    expect(requests().map(request => request.action)).toEqual(step === 'flag' ? ['me', 'proof'] : ['me', 'me', 'proof'])
  })

  it('con la opción apagada no consulta ni ofrece pedidos y solo descarta la sesión de esta tienda', async () => {
    const otherKey = commerceStorageKey('account-v1', 'otra', 'store')
    sessionStorage.setItem(key, JSON.stringify(session))
    sessionStorage.setItem(otherKey, 'otra sesión')
    enabled.mockResolvedValue(false)
    mount()
    expect(await screen.findByText('Compra como invitado')).toBeVisible()
    expect(enabled).toHaveBeenCalledWith(slug)
    await waitFor(() => expect(sessionStorage.getItem(key)).toBeNull())
    expect(sessionStorage.getItem(otherKey)).toBe('otra sesión')
    expect(invoke).not.toHaveBeenCalled()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})
