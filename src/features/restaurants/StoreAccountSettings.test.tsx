import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StoreSettingsPage } from './StoreSettingsPage'

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(), role: 'restaurant_admin',
  store: {
    id: '10000000-0000-4000-8000-000000000001', slug: 'almacen', status: 'active', currency_code: 'ARS',
    store_enabled: true, store_ordering_policy: 'always', store_checkout_whatsapp_enabled: true,
    store_checkout_online_enabled: false, pickup_enabled: true, inventory_mode: 'never_enabled',
  },
}))

vi.mock('../../lib/supabase/client', () => ({
  supabase: {
    rpc: mocks.rpc,
    functions: { invoke: async () => ({ data: { configured: false, readyForPayments: false, environment: 'test' } }) },
  },
}))
vi.mock('./useRestaurant', () => ({ useRestaurant: () => ({ data: mocks.store }) }))
vi.mock('./RestaurantScope', () => ({ useRestaurantScope: () => ({ selected: { id: mocks.store.id, role: mocks.role } }) }))
vi.mock('./PublicChannelsCard', () => ({ PublicChannelsCard: () => null }))

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  render(<MemoryRouter><QueryClientProvider client={client}><StoreSettingsPage /></QueryClientProvider></MemoryRouter>)
  return userEvent.setup()
}

describe('Mis pedidos en la configuración de la tienda', () => {
  beforeEach(() => {
    mocks.role = 'restaurant_admin'
    mocks.rpc.mockReset().mockImplementation((name: string, params: { p_enabled?: boolean }) =>
      name.startsWith('get_store_') ? { abortSignal: async () => ({ data: name === 'get_store_cart_limit' ? null : false, error: null }) }
        : Promise.resolve({ data: params.p_enabled, error: null }))
  })
  afterEach(cleanup)

  it('habilita y deshabilita solo la tienda seleccionada después de confirmar el servidor', async () => {
    const user = mount()
    const enable = await screen.findByRole('button', { name: 'Habilitar Mis pedidos' })
    expect(screen.getByText(/código por correo electrónico/)).toBeVisible()
    await waitFor(() => expect(enable).toBeEnabled())
    expect(mocks.rpc).toHaveBeenCalledTimes(2)
    expect(mocks.rpc).toHaveBeenCalledWith('get_store_cart_limit', { p_restaurant_slug: mocks.store.slug })
    expect(mocks.rpc).toHaveBeenCalledWith('get_store_account_enabled', { p_restaurant_slug: mocks.store.slug })
    await user.click(enable)
    const disable = await screen.findByRole('button', { name: 'Deshabilitar Mis pedidos' })
    expect(mocks.rpc).toHaveBeenCalledWith('set_store_account_enabled', { p_restaurant_slug: mocks.store.slug, p_enabled: true })
    await user.click(disable)
    expect(await screen.findByText(/Se conserva el historial/)).toBeVisible()
    expect(mocks.rpc).toHaveBeenLastCalledWith('set_store_account_enabled', { p_restaurant_slug: mocks.store.slug, p_enabled: false })
    expect(screen.getByRole('button', { name: 'Habilitar Mis pedidos' })).toBeEnabled()
  })

  it('mantiene la opción apagada si el servidor revoca el permiso con la pantalla abierta', async () => {
    const user = mount()
    await screen.findByText('Deshabilitado')
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: '42501' } })
    await user.click(screen.getByRole('button', { name: 'Habilitar Mis pedidos' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/Revisá tus permisos/)
    expect(screen.getByText('Deshabilitado')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Habilitar Mis pedidos' })).toBeEnabled()
  })

  it('mantiene Mis pedidos y permite apagar y recuperar la lista sin cambiar de tienda', async () => {
    const user = mount()
    await screen.findByText('Deshabilitado')
    expect(screen.getByText(/Primero habilitá Mis pedidos/)).toBeVisible()
    expect(screen.queryByRole('button', { name: /Mi lista/ })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Habilitar Mis pedidos' }))
    const button = (action: string) => screen.getByRole('button', { name: action + ' Mi lista de reposición' })
    await waitFor(() => expect(button('Habilitar')).toBeEnabled())
    for (const enabled of [true, false, true]) {
      await user.click(button(enabled ? 'Habilitar' : 'Deshabilitar'))
      await waitFor(() => expect(button(enabled ? 'Deshabilitar' : 'Habilitar')).toBeEnabled())
      expect(mocks.rpc).toHaveBeenLastCalledWith('set_store_replenishment_enabled', {
        p_restaurant_slug: mocks.store.slug, p_enabled: enabled,
      })
      expect(screen.getByRole('button', { name: 'Deshabilitar Mis pedidos' })).toBeEnabled()
      if (!enabled) expect(screen.getByText(/recuperarán sus listas/)).toBeVisible()
    }
  })

  it.each(['order_manager', 'super_admin'])('no ofrece la opción al rol %s sin membresía administrativa local', async role => {
    mocks.role = role
    mount()
    expect(await screen.findByRole('heading', { name: 'Publicación' })).toBeVisible()
    expect(screen.queryByRole('heading', { name: 'Mis pedidos' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Mi lista de reposición' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Máximo de unidades por pedido')).not.toBeInTheDocument()
    expect(mocks.rpc).not.toHaveBeenCalled()
  })
})
