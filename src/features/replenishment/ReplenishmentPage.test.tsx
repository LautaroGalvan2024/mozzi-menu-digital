import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { commerceStorageKey } from '../../lib/commerce-channel'
import type { CartLine } from '../../types/domain'
import type { AccountRequest } from '../account/api'
import { AccountError } from '../account/client'
import { CartProvider } from '../cart/CartProvider'
import { StoreProductConfigurator } from '../store/StoreProductConfigurator'
import { ReplenishmentPage } from './ReplenishmentPage'
import { cartLine, id, item, product, serverNow, slug, snapshot } from './test-fixtures'

const mocks = vi.hoisted(() => ({ account: vi.fn(), load: vi.fn(), products: vi.fn(), request: vi.fn() }))
vi.mock('../account/StoreAccount', () => ({ useStoreAccount: mocks.account }))
vi.mock('./queries', async importOriginal => ({
  ...await importOriginal<typeof import('./queries')>(), loadSnapshot: mocks.load,
}))
vi.mock('../public-menu/api', () => ({ fetchPublicProductsByIds: mocks.products }))
vi.mock('../public-menu/usePublicCatalog', () => ({
  usePublicStoreCatalog: () => ({
    serverNow, groups: [{ id: id(2), variants: [product(2)] }], pages: {}, meta: {},
  }),
}))

const { restaurant } = snapshot().meta
const basket = commerceStorageKey('cart', slug, 'store')
function mount(initial?: CartLine) {
  render(<MemoryRouter initialEntries={['/t/' + slug + '/mi-lista']}>
    <CartProvider><Routes>
      <Route path="/t/:slug/mi-lista" element={<ReplenishmentPage slug={slug} restaurant={restaurant}
        request={mocks.request as AccountRequest} {...(initial && { initialItem: initial })} />} />
      <Route path="/t/:slug/carrito" element={<p>Carrito en revisión</p>} />
    </Routes></CartProvider>
  </MemoryRouter>)
  return userEvent.setup()
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  vi.resetAllMocks()
  mocks.account.mockReturnValue({
    slug, enabled: true, listEnabled: true, session: { sessionToken: 'a'.repeat(40), profile: { id: id(800) } },
    onError: vi.fn(),
  })
  mocks.load.mockResolvedValue(snapshot())
  mocks.request.mockResolvedValue({ orders: [], habits: [], hasMore: false })
  mocks.products.mockResolvedValue({ products: [product(1), product(2)], revision: 4 })
})
afterEach(() => {
  cleanup()
  localStorage.clear()
  sessionStorage.clear()
})

describe('Mi lista de reposición', () => {
  it('starts unselected, uses a temporary target and applies only the shortfall after review', async () => {
    const records = JSON.stringify([cartLine(1, 4)])
    localStorage.setItem(basket, records)
    const user = mount()
    const choose = await screen.findByLabelText('Elegir Producto 1')
    expect(choose).not.toBeChecked()
    const quantity = screen.getByLabelText('Cantidad de Producto 1')
    await user.clear(quantity)
    await user.type(quantity, '7')
    expect(choose).toBeChecked()
    expect(screen.getByText('Habitual 6 · hoy 7')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Revisar carrito' }))
    expect(await screen.findByText('4 en carrito + 3 = 7')).toBeVisible()
    expect(JSON.parse(localStorage.getItem(basket)!)[0].quantity).toBe(4)
    await user.click(screen.getByRole('button', { name: 'Seguir revisando' }))
    expect(await screen.findByLabelText('Cantidad de Producto 1')).toHaveValue('7')
    await user.click(screen.getByRole('button', { name: 'Revisar carrito' }))
    await user.click(await screen.findByRole('button', { name: 'Agregar 3 unidades al carrito' }))
    expect(await screen.findByText('Carrito en revisión')).toBeVisible()
    expect(JSON.parse(localStorage.getItem(basket)!)).toMatchObject([{ productId: id(1), quantity: 7 }])
  })

  it('revalidates reduced unit-only limits without losing the weekly target or the cart', async () => {
    const records = JSON.stringify([cartLine(1, 4)])
    localStorage.setItem(basket, records)
    const data = snapshot()
    data.source.maxOrderUnits = 900
    mocks.load.mockResolvedValue(data)
    const user = mount()
    const quantity = await screen.findByLabelText('Cantidad de Producto 1')
    await user.clear(quantity)
    await user.type(quantity, '900')
    await user.click(screen.getByRole('button', { name: 'Revisar carrito' }))
    const confirm = await screen.findByRole('button', { name: 'Agregar 896 unidades al carrito' })
    const reduced = snapshot()
    reduced.source.maxOrderUnits = 120
    mocks.load.mockResolvedValue(reduced)
    await user.click(confirm)
    expect(await screen.findByText('900 de 120 unidades')).toBeVisible()
    expect(screen.queryByText(/de 25 renglones/)).toBeNull()
    expect(screen.getByLabelText('Elegir Producto 1')).toBeChecked()
    expect(screen.getByLabelText('Cantidad de Producto 1')).toHaveValue('900')
    expect(localStorage.getItem(basket)).toBe(records)
  })

  it('shows a combined six-unit quote without pooling prices across separate checkout lines', async () => {
    const line = { ...cartLine(1, 4), notes: 'En bolsa aparte' }
    localStorage.setItem(basket, JSON.stringify([line]))
    mocks.load.mockResolvedValue(snapshot([{ ...item(1, 6), lineTotalCents: 4200 }], [
      product(1, { quantityThreshold: { minimumQuantity: 6, unitPriceCents: 700 } }),
    ]))
    const user = mount()
    await user.click(await screen.findByLabelText('Elegir Producto 1'))
    expect(screen.getByText('4 en carrito · sumás 2')).toBeVisible()
    expect(screen.queryByText(/Desde 6 unidades/)).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Revisar carrito' }))
    const review = await screen.findByText('4 en carrito + 2 = 6')
    expect(review).toBeVisible()
    const row = within(review.closest('li')!)
    expect(row.getByText(/Ahora · 6 por .*60,00/)).toBeVisible()
    expect(row.getByText(/Las ofertas se calculan por renglón/)).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Agregar 2 unidades al carrito' }))
    expect(await screen.findByText('Carrito en revisión')).toBeVisible()
    expect(JSON.parse(localStorage.getItem(basket)!)).toMatchObject([line, { quantity: 2, notes: '' }])
  })

  it('filters by code and accent, selects 79 eligible products without a row limit', async () => {
    const numbers = Array.from({ length: 80 }, (_, i) => i + 1)
    mocks.load.mockResolvedValue(snapshot(numbers.map(n => item(n)), numbers.map(n => product(n, {
      name: `Azúcar ${n}`, code: `AR${n}`, available: n !== 80,
    }))))
    const user = mount()
    const search = await screen.findByLabelText('Buscar en mi lista')
    await user.type(search, 'azucar ar12')
    await user.click(screen.getByRole('button', { name: 'Marcar visibles' }))
    expect(screen.getByLabelText('Elegir Azúcar 12')).toBeChecked()
    await user.clear(search)
    await user.click(screen.getByRole('button', { name: 'Marcar categoría' }))
    expect(screen.getByRole('button', { name: 'Revisar carrito' })).toBeEnabled()
    expect(screen.queryByText('Ajustá tu selección')).toBeNull()
    expect(screen.getByText('Elegidos · 79')).toBeVisible()
    expect(screen.queryByLabelText('Elegir Azúcar 80')).toBeNull()
    expect(mocks.load).toHaveBeenCalledTimes(1)
  }, 15000)

  it('preserves existing records when the product detail arrives before the account snapshot', async () => {
    const user = mount(cartLine(2, 3))
    expect(await screen.findByLabelText('Cantidad habitual de Producto 2')).toHaveValue('3')
    expect(screen.getByLabelText('Cantidad habitual de Producto 1')).toHaveValue('6')
    await user.click(screen.getByRole('button', { name: 'Quitar Producto 1 de la lista' }))
    await user.click(screen.getByRole('button', { name: 'Deshacer' }))
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(2))
    const edit = mocks.load.mock.calls[1]?.[2]
    expect(edit.version).toBe(2)
    expect(edit.items).toEqual([
      { productId: id(2), quantity: 3, optionIds: [] }, { productId: id(1), quantity: 6, optionIds: [] },
    ])
  })

  it('opens the existing quantity for a duplicate detail and does not replace the weekly target', async () => {
    const user = mount(cartLine(1, 8))
    expect(await screen.findByText(/Ya estaba en tu lista/)).toBeVisible()
    expect(screen.getByLabelText('Cantidad habitual de Producto 1')).toHaveValue('6')
    await user.click(screen.getByRole('button', { name: 'Cancelar' }))
    await user.click(await screen.findByLabelText('Elegir Producto 1'))
    await user.click(screen.getByRole('button', { name: 'Editar lista' }))
    await user.click(screen.getByLabelText('Sumar · Cantidad habitual de Producto 1'))
    expect(screen.getByText(/Para hoy elegiste 6/)).toBeVisible()
    mocks.load.mockResolvedValue(snapshot([item(1, 7)]))
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    expect(await screen.findByText('Habitual 7 · hoy 6')).toBeVisible()
  })

  it('imports chosen products only and presents a conflict without silently discarding the draft', async () => {
    mocks.request.mockResolvedValue({ orders: [], habits: [{ id: id(4), version: 1, name: 'Semanal', items: [item(1), item(2, 2), item(2, 3)] }], hasMore: false })
    const user = mount()
    await user.click(await screen.findByRole('button', { name: 'Editar lista' }))
    await user.click(await screen.findByRole('button', { name: 'Traer un habitual' }))
    await user.click(screen.getByRole('button', { name: /Semanal/ }))
    const repeated = await screen.findByText('Ya incluido')
    expect(within(repeated.closest('label')!).getByRole('checkbox')).toBeDisabled()
    await user.click(screen.getByRole('checkbox', { name: '5 × Producto 2' }))
    await user.click(screen.getByRole('button', { name: 'Agregar a la lista (1)' }))
    mocks.load.mockRejectedValueOnce(new AccountError('STORE_LIST_CONFLICT'))
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/otro equipo/)
    expect(screen.getByLabelText('Cantidad habitual de Producto 2')).toHaveValue('5')
    await user.click(screen.getByRole('button', { name: 'Volver a cargar' }))
    expect(await screen.findByRole('heading', { name: 'Mi lista de reposición' })).toBeVisible()
    expect(screen.queryByLabelText('Elegir Producto 2')).toBeNull()
  })

  it('keeps the store action independent from cart and omits notes from a list save', async () => {
    const entry = product(1)
    const add = vi.fn()
    const save = vi.fn()
    render(<StoreProductConfigurator restaurant={restaurant} group={{ id: entry.id, variants: [entry], family: null, categoryId: entry.categoryId }}
      acceptsOrders onAdd={add} onSaveToList={save} />)
    const user = userEvent.setup()
    await user.click(screen.getByText(/Agregar una aclaración/))
    await user.type(screen.getByLabelText('¿Querés aclarar algo?'), 'Sólo hoy')
    await user.click(screen.getByLabelText('Sumar uno'))
    await user.click(screen.getByRole('button', { name: 'Guardar en mi lista' }))
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ quantity: 2, notes: '', productId: entry.id }))
    expect(add).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: /Agregar al carrito/ }))
    expect(add).toHaveBeenCalledWith(expect.objectContaining({ quantity: 2, notes: 'Sólo hoy' }))
  })
})
