import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CheckoutAccount } from './CheckoutAccount'
import { SaveOrder } from './SaveOrder'

const { call, establish, onError } = vi.hoisted(() => ({
  call: vi.fn(), establish: vi.fn(), onError: vi.fn(),
}))
vi.mock('./client', async importOriginal => ({
  ...await importOriginal<typeof import('./client')>(), accountCall: call,
}))
vi.mock('./StoreAccount', () => ({
  useStoreAccount: () => ({ slug: 'almacen', enabled: true, session: null, establish, onError }),
}))

const session = {
  sessionToken: 's'.repeat(43),
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
  profile: { id: '20000000-0000-4000-8000-000000000001', email: 'ana@example.com', firstName: 'Ana', lastName: 'Díaz' },
}

async function verifyAndCancel(user: ReturnType<typeof userEvent.setup>, cancel: string | (() => void)) {
  let finish!: () => void
  const pending = new Promise(resolve => { finish = () => resolve(session) })
  call.mockResolvedValueOnce({ sent: true }).mockReturnValueOnce(pending)
  await user.type(await screen.findByLabelText('Correo electrónico'), session.profile.email)
  await user.click(screen.getByRole('button', { name: 'Enviar código por correo' }))
  await user.type(await screen.findByLabelText('Código de verificación'), '246810')
  await user.click(screen.getByRole('button', { name: 'Verificar código' }))
  expect(call.mock.calls.at(-1)?.[1].action).toBe('verify')
  if (typeof cancel === 'function') cancel()
  else await user.click(screen.getByRole('button', { name: cancel }))
  await act(async () => { finish(); await pending })
}

describe('Ingreso con código por correo', () => {
  afterEach(() => { cleanup(); vi.resetAllMocks() })

  it('ignora una verificación tardía si ya se envió la compra de invitado', async () => {
    const user = userEvent.setup()
    const onGuest = vi.fn()
    const { rerender } = render(<CheckoutAccount guest={false} onGuest={onGuest} locked={false} />)
    await user.click(screen.getByRole('button', { name: 'Ingresar con mi correo' }))
    await verifyAndCancel(user, () => rerender(<CheckoutAccount guest={false} onGuest={onGuest} locked sending />))
    expect(establish).not.toHaveBeenCalled()
    expect(onGuest).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Ingresar con mi correo' })).toBeDisabled()
  })

  it('permite corregir el correo y verifica la última dirección sin requerir un pedido', async () => {
    const user = userEvent.setup()
    const onGuest = vi.fn()
    call.mockResolvedValueOnce({ sent: true }).mockResolvedValueOnce({ sent: true }).mockResolvedValueOnce(session)
    render(<CheckoutAccount guest={false} onGuest={onGuest} locked={false} />)
    await user.click(screen.getByRole('button', { name: 'Ingresar con mi correo' }))
    await user.type(await screen.findByLabelText('Correo electrónico'), 'otro@example.com')
    await user.click(screen.getByRole('button', { name: 'Enviar código por correo' }))
    expect(await screen.findByRole('button', { name: /Reenviar en/ })).toBeDisabled()
    await user.type(screen.getByLabelText('Código de verificación'), '123456')
    await user.click(screen.getByRole('button', { name: 'Cambiar correo' }))
    const email = screen.getByLabelText('Correo electrónico')
    await user.clear(email)
    await user.type(email, session.profile.email)
    await user.click(screen.getByRole('button', { name: 'Enviar código por correo' }))
    const code = await screen.findByLabelText('Código de verificación')
    expect(code).toHaveValue('')
    await user.type(code, '012345')
    await user.click(screen.getByRole('button', { name: 'Verificar código' }))
    expect(call.mock.calls.map(([, payload]) => payload)).toEqual([
      { action: 'send', email: 'otro@example.com' },
      { action: 'send', email: session.profile.email },
      { action: 'verify', email: session.profile.email, code: '012345' },
    ])
    expect(establish).toHaveBeenCalledWith(session)
    expect(onGuest).toHaveBeenCalledWith(false)
  })

  it('no permite iniciar sesión durante el envío de un checkout bloqueado', () => {
    render(<CheckoutAccount guest={false} onGuest={vi.fn()} locked />)
    expect(screen.getByRole('button', { name: 'Ingresar con mi correo' })).toBeDisabled()
    expect(call).not.toHaveBeenCalled()
  })

  it('respeta la elección de comprar como invitado aunque el código sea válido', async () => {
    const user = userEvent.setup()
    const onGuest = vi.fn()
    render(<CheckoutAccount guest={false} onGuest={onGuest} locked={false} />)
    await user.click(screen.getByRole('button', { name: 'Ingresar con mi correo' }))
    await verifyAndCancel(user, 'Continuar como invitado')
    expect(onGuest.mock.calls).toEqual([[true]])
    expect(establish).not.toHaveBeenCalled()
  })

  it('volver al pedido cancela el ingreso y el guardado de la compra', async () => {
    const user = userEvent.setup()
    call.mockResolvedValueOnce({
      claimed: false, claimUntil: new Date(Date.now() + 60_000).toISOString(),
    })
    render(<MemoryRouter><SaveOrder actionId="10000000-0000-4000-8000-000000000001" recoveryToken={'r'.repeat(43)} /></MemoryRouter>)
    await user.click(await screen.findByRole('button', { name: /Guardar este pedido/ }))
    await verifyAndCancel(user, 'Volver al pedido')
    expect(call.mock.calls.map(([, payload]) => payload.action)).toEqual(['proof', 'send', 'verify'])
    expect(establish).not.toHaveBeenCalled()
  })
})
