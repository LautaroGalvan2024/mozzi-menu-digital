import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CartLine, PublicProduct } from '../../types/domain'
import { orderLimitsFor } from '../cart/cartOrderLimits'
import { CartProvider } from '../cart/CartProvider'
import { buildRepeatReview, repeatLine, type RepeatSource } from '../checkout/repeat-order'
import { fetchPublicProductsByIds } from '../public-menu/api'
import type { AccountRequest } from './api'
import { AccountError } from './client'
import { groupHabitRows, habitItems } from './habit-items'
import OrderHistory from './OrderHistory'

const slug = 'almacen'
const cartKey = 'mozzi:cart:store:almacen'
const actionId = '10000000-0000-4000-8000-000000000001'
const productId = '20000000-0000-4000-8000-000000000001'
const product: PublicProduct = {
  id: productId, name: 'Arroz', code: 'ARR', available: true, basePriceCents: 1000,
  quantityThreshold: { minimumQuantity: 3, unitPriceCents: 800 },
  categoryId: 'arroz', description: '', promotionalPriceCents: null, promotionStartsAt: null, promotionEndsAt: null,
  imagePath: null, featured: false, sortOrder: 1, quantityPrices: [], optionGroups: [],
}
const second = { ...product, id: '30000000-0000-4000-8000-000000000001', name: 'Leche' }
const item = { productId, name: product.name, quantity: 2, lineTotalCents: 2000, optionIds: [] }
const source: RepeatSource = {
  actionId, serverNow: '2026-12-11T22:00:00Z', minimumOrderCents: 5000,
  currencyCode: 'ARS', locale: 'es-AR', stockCaps: [], items: [item],
}
const cartLine: CartLine = { ...repeatLine(item, product, new Date(source.serverNow)), quantity: 1, key: actionId }
const order = {
  ...source, status: 'completed', displayNumber: 'QA-1', createdAt: source.serverNow, totalCents: 2000,
}
const habit = { name: 'Semanal', id: actionId, version: 3, items: [item] }
const request = vi.fn()
const cartLimit = vi.fn()
const refreshCatalog = vi.fn()

vi.mock('../public-menu/api', () => ({ fetchPublicProductsByIds: vi.fn() }))
vi.mock('../public-menu/usePublicCatalog', () => ({
  usePublicStoreCatalog: () => ({
    serverNow: source.serverNow,
    groups: [{ id: second.id, variants: [second] }],
    pages: {}, meta: { data: { restaurant: { currencyCode: 'ARS', locale: 'es-AR', maxOrderUnits: cartLimit() } }, refetch: refreshCatalog },
  }),
}))

function mount() {
  render(<QueryClientProvider client={new QueryClient()}>
    <MemoryRouter initialEntries={['/t/almacen/mis-pedidos']}>
      <CartProvider><Routes>
        <Route path="/t/almacen/mis-pedidos" element={<OrderHistory slug={slug} request={request as AccountRequest} />} />
        <Route path="/t/almacen/carrito" element={<p>Carrito en revisión</p>} />
      </Routes></CartProvider>
    </MemoryRouter>
  </QueryClientProvider>)
  return userEvent.setup()
}

describe('Mis pedidos', () => {
  beforeEach(() => {
    cartLimit.mockReset()
    refreshCatalog.mockReset()
    localStorage.clear()
    localStorage.setItem(cartKey, JSON.stringify([cartLine]))
    request.mockReset().mockImplementation(async ({ action }) => {
      if (action === 'history') return { orders: [order], habits: [habit], hasMore: false }
      if (action === 'source') return source
      return { ok: true }
    })
    vi.mocked(fetchPublicProductsByIds).mockReset().mockResolvedValue({ products: [product, second], revision: 1 })
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value(this: HTMLDialogElement) { this.setAttribute('open', '') } })
    Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value(this: HTMLDialogElement) { this.removeAttribute('open'); this.dispatchEvent(new Event('close')) } })
  })
  afterEach(cleanup)

  it('renders a large historical order only when opened and never truncates its items', async () => {
    const items = Array.from({ length: 900 }, (_, index) => ({ ...item, quantity: 1, name: `Referencia ${index + 1}` }))
    request.mockResolvedValueOnce({ orders: [{ ...order, items }], habits: [], hasMore: false })
    const user = mount()
    const summary = await screen.findByText('Ver productos (900)')
    expect(screen.queryByText('1 × Referencia 1')).toBeNull()
    await user.click(summary)
    expect(await screen.findByText('1 × Referencia 900')).toBeVisible()
    expect(screen.getByText('1 × Referencia 1')).toBeVisible()
  })

  it('uses the same creation key when a save times out and a different key for another habit', async () => {
    const user = mount()
    const prepare = async () => {
      await user.click(await screen.findByRole('button', { name: 'Guardar como habitual' }))
      await user.type(screen.getByLabelText('Nombre del habitual'), 'Viernes')
    }
    const save = () => user.click(screen.getByRole('button', { name: 'Guardar habitual' }))
    await prepare()
    request.mockRejectedValueOnce(new Error('Se interrumpió la conexión.'))
    await save()
    expect(await screen.findByRole('alert')).toHaveTextContent('Se interrumpió la conexión.')
    await save()
    expect(await screen.findByText('Guardamos tu habitual.')).toBeVisible()
    await prepare()
    await save()
    const calls = request.mock.calls.map(([input]) => input).filter(input => input.action === 'saveHabit')
    expect(calls).toHaveLength(3)
    expect(calls[0]).toEqual({
      action: 'saveHabit', createKey: expect.stringMatching(/^[0-9a-f-]{36}$/i), name: 'Viernes',
      items: [{ productId, quantity: 2, optionIds: [] }],
    })
    expect(calls[1]).toEqual(calls[0])
    expect(calls[2].createKey).not.toBe(calls[0].createKey)
    expect(localStorage.getItem(cartKey)).toEqual(JSON.stringify([cartLine]))
  })

  it('edits a 900-unit habit and preserves its draft if the capacity changes during the save', async () => {
    cartLimit.mockReturnValue(900)
    const user = mount()
    await user.click(await screen.findByRole('button', { name: 'Editar' }))
    const input = await screen.findByLabelText('Cantidad de Arroz')
    await user.clear(input)
    await user.type(input, '900')
    request.mockRejectedValueOnce(new AccountError('ORDER_CAPACITY_EXCEEDED'))
    refreshCatalog.mockImplementation(() => cartLimit.mockReturnValue(80))
    const save = screen.getByRole('button', { name: 'Guardar habitual' })
    await user.click(save)
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      action: 'saveHabit', items: [{ productId, quantity: 900, optionIds: [] }],
    }))
    expect(await screen.findByRole('alert')).toHaveTextContent('actualizó el límite')
    expect(refreshCatalog).toHaveBeenCalledOnce()
    const preserved = screen.getByLabelText('Cantidad de Arroz')
    expect(preserved).toHaveValue('900')
    expect(save).toBeDisabled()
    await user.clear(preserved)
    await user.type(preserved, '80')
    await user.click(save)
    expect(await screen.findByText('Guardamos tu habitual.')).toBeVisible()
    expect(localStorage.getItem(cartKey)).toEqual(JSON.stringify([cartLine]))
  })

  it('preserves a conflicting draft and loads the latest version when reopened', async () => {
    const user = mount()
    await user.click(await screen.findByRole('button', { name: 'Editar' }))
    await user.type(screen.getByLabelText('Nombre del habitual'), ' de Ana')
    request.mockRejectedValueOnce(new AccountError('STORE_HABIT_CONFLICT'))
      .mockResolvedValueOnce({ orders: [order], habits: [{ ...habit, name: 'Mensual', version: 4 }], hasMore: false })
    await user.click(screen.getByRole('button', { name: 'Guardar habitual' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('El habitual cambió')
    expect(screen.getByLabelText('Nombre del habitual')).toHaveValue('Semanal de Ana')
    await user.click(screen.getByRole('button', { name: 'Cancelar' }))
    await user.click(within(await screen.findByRole('article', { name: 'Mensual' })).getByRole('button', { name: 'Editar' }))
    expect(screen.getByLabelText('Nombre del habitual')).toHaveValue('Mensual')
    await user.click(screen.getByRole('button', { name: 'Guardar habitual' }))
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ action: 'saveHabit', id: actionId, version: 4 }))
  })

  it('can add, change and remove items without touching the cart or submitting an order', async () => {
    const user = mount()
    await user.click(await screen.findByRole('button', { name: 'Editar' }))
    await user.click(screen.getByRole('button', { name: 'Agregar productos' }))
    await user.click(screen.getByRole('button', { name: /Leche/ }))
    expect(screen.queryByText('Observaciones para este producto')).toBeNull()
    await user.click(screen.getByRole('button', { name: /Agregar al habitual/ }))
    await user.click(screen.getByRole('button', { name: 'Quitar Arroz' }))
    const quantity = screen.getByLabelText('Cantidad de Leche')
    await user.clear(quantity)
    await user.type(quantity, '40')
    await user.click(screen.getByRole('button', { name: 'Guardar habitual' }))
    expect(await screen.findByText('Guardamos tu habitual.')).toBeVisible()
    expect(request).toHaveBeenCalledWith({
      action: 'saveHabit', id: actionId, version: 3, name: 'Semanal',
      items: [{ productId: second.id, quantity: 40, optionIds: [] }],
    })
    expect(localStorage.getItem(cartKey)).toEqual(JSON.stringify([cartLine]))
  })

  it('keeps a cancelled draft and a cancelled review out of storage', async () => {
    const user = mount()
    await user.click(await screen.findByRole('button', { name: 'Guardar como habitual' }))
    await user.type(screen.getByLabelText('Nombre del habitual'), 'Viernes')
    await user.click(screen.getByRole('button', { name: 'Cancelar' }))
    await user.click(within(screen.getByRole('article', { name: 'Semanal' })).getByRole('button', { name: 'Volver a pedir' }))
    expect(await screen.findByText('Precio por cantidad aplicado')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(await screen.findByText('Semanal')).toBeVisible()
    expect(request).toHaveBeenCalledWith({ action: 'source', habitId: actionId, cartProductIds: [productId] })
    expect(request).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'saveHabit' }))
    expect(localStorage.getItem(cartKey)).toEqual(JSON.stringify([cartLine]))
  })

  it.each(['before', 'during'])('protects an uncertain checkout %s a repeat review', async timing => {
    const key = 'mozzi:checkout-attempt:store:almacen'
    const attempt = (status: string) => sessionStorage.setItem(key, JSON.stringify({
      version: 2, fingerprint: 'f'.repeat(64), idempotencyKey: actionId, status, createdAt: Date.now(),
    }))
    try {
      const user = mount()
      if (timing === 'before') attempt('uncertain')
      await user.click(within(await screen.findByRole('article', { name: 'Semanal' })).getByRole('button', { name: 'Volver a pedir' }))
      if (timing === 'during') {
        const confirm = await screen.findByRole('button', { name: 'Combinar con mi carrito' })
        vi.mocked(fetchPublicProductsByIds).mockImplementationOnce(async () => {
          attempt('uncertain')
          return { products: [product], revision: 1 }
        })
        await user.click(confirm)
      }
      expect(await screen.findByRole('alert')).toHaveTextContent('pedido pendiente de confirmar')
      expect(localStorage.getItem(cartKey)).toBe(JSON.stringify([cartLine]))
      attempt('rejected')
      await user.click(screen.getByRole('button', { name: 'Volver a revisar' }))
      await user.click(await screen.findByRole('button', { name: 'Combinar con mi carrito' }))
      expect(await screen.findByText('Carrito en revisión')).toBeVisible()
    } finally {
      sessionStorage.removeItem(key)
    }
  })

  it('reprices the combined cart, requires a second review after changes and only then navigates', async () => {
    const user = mount()
    await user.click(within(await screen.findByRole('article', { name: 'Pedido QA-1' })).getByRole('button', { name: 'Volver a pedir' }))
    const confirm = () => screen.findByRole('button', { name: 'Combinar con mi carrito' })
    expect(await screen.findByText('3 × Arroz')).toBeVisible()
    expect(screen.getByText(/El mínimo actual/)).toBeVisible()
    vi.mocked(fetchPublicProductsByIds).mockResolvedValue({
      products: [{ ...product, promotionalPriceCents: 700 }], revision: 2,
    })
    await user.click(await confirm())
    expect(await screen.findByText(/Actualizamos la revisión/)).toBeVisible()
    expect(screen.getByText('Oferta vigente')).toBeVisible()
    expect(localStorage.getItem(cartKey)).toEqual(JSON.stringify([cartLine]))
    await user.click(await confirm())
    expect(await screen.findByText('Carrito en revisión')).toBeVisible()
    expect(JSON.parse(localStorage.getItem(cartKey)!)).toEqual([
      expect.objectContaining({ quantity: 3, key: actionId, unitPriceCents: 700 }),
    ])
  })

  it('keeps newer changes made in another tab until the new basket is accepted', async () => {
    const user = mount()
    await user.click(within(await screen.findByRole('article', { name: 'Semanal' })).getByRole('button', { name: 'Volver a pedir' }))
    const button = await screen.findByRole('button', { name: 'Combinar con mi carrito' })
    const other = JSON.stringify([{ ...cartLine, quantity: 4 }])
    localStorage.setItem(cartKey, other)
    await user.click(button)
    expect(await screen.findByText(/otra pestaña/)).toBeVisible()
    expect(await screen.findByText('6 × Arroz')).toBeVisible()
    expect(localStorage.getItem(cartKey)).toEqual(other)
  })
})

describe('Recompra con un carrito ocupado', () => {
  it('keeps different variants and optional extras separate while refreshing prices', () => {
    const family = { id: actionId, name: 'Arroz', description: '', imagePath: null, axes: ['Peso'] }
    const option = { id: '40000000-0000-4000-8000-000000000001', name: 'Caja', priceDeltaCents: 50, sortOrder: 0 }
    const small = {
      ...product, family, variantAttributes: { Peso: '500 g' },
      optionGroups: [{ id: 'envase', name: 'Envase', required: false, minSelect: 0, maxSelect: 1, sortOrder: 0, options: [option] }],
    }
    const large = { ...second, family, variantAttributes: { Peso: '1 kg' }, basePriceCents: 1600 }
    const existing = { ...cartLine, selectedOptions: [{ ...option, groupName: 'Envase', priceDeltaCents: 10 }] }
    const result = buildRepeatReview({ ...source, items: [item, { ...item, productId: large.id }] }, [small, large], [existing])
    expect(result.rows.map(({ line, total }) => [line.productName, line.quantity, total])).toEqual([
      ['Arroz · Peso: 500 g', 1, 1050], ['Arroz · Peso: 500 g', 2, 2000], ['Arroz · Peso: 1 kg', 2, 3200],
    ])
    expect(result.rows[0]?.line).toMatchObject({ key: existing.key, selectedOptions: [{ id: option.id, priceDeltaCents: 50 }] })
    expect(existing.selectedOptions[0]?.priceDeltaCents).toBe(10)
    expect(result.addedUnits).toBe(4)
    expect(result.subtotal).toBe(6250)
  })

  it('deducts stock across configurations, preserves notes, blocks an invalid existing cart', () => {
    const noted = { ...cartLine, notes: 'Pedido aparte' }
    const stock = { ...source, stockCaps: [{ productId, quantity: 2 }] }
    const result = buildRepeatReview(stock, [product], [noted])
    expect(result.rows.map(row => [row.line.quantity, row.line.notes])).toEqual([[1, 'Pedido aparte'], [1, '']])
    expect(result.notices[0]?.reason).toContain('1 de 2')
    expect(buildRepeatReview(stock, [product], [{ ...noted, quantity: 3 }]).blocked).toBe(true)
    expect(buildRepeatReview(source, [], [noted]).blocked).toBe(true)
    expect(buildRepeatReview(source, [product], [noted]).addedUnits).toBe(2)
  })

  it('applies custom unit-only limits to habits and combined orders', () => {
    const custom = orderLimitsFor(900)
    const rows = Array.from({ length: 900 }, (_, i) => ({ ...item, productId: String(i), quantity: 1 }))
    expect(habitItems(rows, custom)).toHaveLength(900)
    expect(() => habitItems([...rows, item], custom)).toThrow(/900 unidades/)
    const basket = [{ ...cartLine, quantity: 899 }]
    const review = buildRepeatReview({ ...source, maxOrderUnits: 900 }, [product], basket)
    expect(review).toMatchObject({ totalUnits: 900, addedUnits: 1, subtotal: 720000 })
    expect(review.notices[0]?.reason).toContain('900 unidades')
    expect(basket[0]?.quantity).toBe(899)
    expect(buildRepeatReview({ ...source, maxOrderUnits: 250 }, [product], basket).blocked).toBe(true)
  })

  it('keeps 25 annotated rows, permits another row and enforces only the default 100 units', () => {
    const full = Array.from({ length: 25 }, (_, index) => ({ ...cartLine, key: String(index), notes: String(index) }))
    const expanded = buildRepeatReview(source, [product], full)
    expect(expanded.rows).toHaveLength(26)
    expect(expanded.addedUnits).toBe(2)
    const combined = buildRepeatReview(source, [product], [{ ...cartLine, quantity: 99 }])
    expect(combined.totalUnits).toBe(100)
    expect(combined.addedUnits).toBe(1)
    expect(combined.subtotal).toBe(80000)
    expect(combined.notices[0]?.reason).toContain('100 unidades')
    expect(habitItems([...full.map(row => ({ ...item, quantity: row.quantity })), item])).toHaveLength(26)
    expect(() => habitItems([{ ...item, quantity: 100 }, item])).toThrow(/100 unidades/)
    expect(habitItems(groupHabitRows([item, item]))).toEqual([{ productId, quantity: 4, optionIds: [] }])
  })
})
