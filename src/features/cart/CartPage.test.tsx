import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CartLine, PublicMenu, PublicProduct } from '../../types/domain'
import { CartPage } from './CartPage'
import { CartProvider } from './CartProvider'
import { validateCartLine } from './cartValidation'

const PRODUCT = '10000000-0000-4000-8000-000000000001'
const OPTION = '10000000-0000-4000-8000-000000000002'
const GROUP = '10000000-0000-4000-8000-000000000003'
const category = '10000000-0000-4000-8000-000000000004'
const mocks = vi.hoisted(() => ({ menu: {} as PublicMenu, groupProducts: [] as PublicProduct[], fetching: false, updatedAt: 1 }))
vi.mock('../public-menu/usePublicMenu', () => ({ usePublicMenu: () => ({ data: mocks.menu, dataUpdatedAt: mocks.updatedAt, isLoading: false, isFetching: mocks.fetching, error: null, refreshError: null }) }))
vi.mock('../public-menu/api', () => ({
  fetchPublicCatalogGroup: async () => {
    const first = mocks.groupProducts[0]!
    return {
      revision: 1,
      group: {
        id: first.family?.id ?? first.id,
        categoryId: first.categoryId,
        family: first.family ?? null,
        variants: mocks.groupProducts,
      },
    }
  },
}))
vi.mock('../../lib/supabase/client', () => ({ publicAssetUrl: () => null }))
const product: PublicProduct = { id: PRODUCT, categoryId: category, code: 'P-1', name: 'Arroz', description: '', basePriceCents: 1000, promotionalPriceCents: null, promotionStartsAt: null, promotionEndsAt: null, imagePath: null, available: true, featured: false, sortOrder: 0, quantityPrices: [], optionGroups: [{ id: GROUP, name: 'Preparación', required: true, minSelect: 1, maxSelect: 1, sortOrder: 0, options: [{ id: OPTION, name: 'Integral', priceDeltaCents: 100, sortOrder: 0 }] }] }
const line: CartLine = { key: '20000000-0000-4000-8000-000000000001', productId: PRODUCT, productName: 'Arroz', productImagePath: null, quantity: 2, notes: 'Sin sal, por favor', unitPriceCents: 1000, quantityPrices: [], selectedOptions: [{ id: OPTION, groupName: 'Preparación', name: 'Integral', priceDeltaCents: 100 }] }
function fixture(products: PublicProduct[] = [product]): PublicMenu {
  return { restaurant: { id: '30000000-0000-4000-8000-000000000001', slug: 'mozzi', name: 'Mozzi', tradeName: 'Mozzi', description: '', address: 'Calle Uno', city: 'Rafaela', timezone: 'America/Argentina/Cordoba', pickupEnabled: true, deliveryEnabled: false, isOpen: true, minimumOrderCents: 0, whatsappPhone: '+5493492123456', currencyCode: 'ARS', locale: 'es-AR', logoPath: null, coverPath: null, primaryColor: '#000000', secondaryColor: '#ffffff', defaultPreparationMinutes: 30, nextOpeningAt: null }, categories: [{ id: category, name: 'Platos', slug: 'platos', description: '', imagePath: null, sortOrder: 0, products }], paymentMethods: [], deliveryZones: [], businessHours: [], specialHours: [] }
}
let queryClient: QueryClient
function app(prefix = '/r') { return <QueryClientProvider client={queryClient}><MemoryRouter initialEntries={[`${prefix}/mozzi/carrito`]}><CartProvider><Routes><Route path={`${prefix}/:restaurantSlug/carrito`} element={<CartPage />} /><Route path={`${prefix}/:restaurantSlug/checkout`} element={<p>Checkout habilitado</p>} /></Routes></CartProvider></MemoryRouter></QueryClientProvider> }
function stored(): CartLine[] { return JSON.parse(localStorage.getItem('mozzi:cart:mozzi')!) }

describe('cart validation and deliberate reconfiguration', () => {
  beforeEach(() => {
    localStorage.clear(); mocks.menu = fixture(); mocks.groupProducts = [product]; mocks.fetching = false; mocks.updatedAt = 1
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    localStorage.setItem('mozzi:cart:mozzi', JSON.stringify([line]))
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value(this: HTMLDialogElement) { this.setAttribute('open', '') } })
    Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value(this: HTMLDialogElement) { this.removeAttribute('open'); this.dispatchEvent(new Event('close')) } })
  })
  afterEach(() => { cleanup(); vi.useRealTimers() })

  it('refreshes threshold rules and reprices all units when quantity rises or falls', async () => {
    mocks.menu = fixture([{ ...product, quantityThreshold: { minimumQuantity: 3, unitPriceCents: 800 } }])
    render(app())
    await screen.findByRole('link', { name: 'Continuar' })
    const article = screen.getByRole('article', { name: 'Arroz' })
    expect(within(article).getByText(/22,00/)).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Sumar Arroz' }))
    expect(within(article).getByText(/27,00/)).toBeVisible()
    expect(within(article).getByText(/c\/u desde 3 unidades/)).toHaveTextContent('8,00')
    await userEvent.click(screen.getByRole('button', { name: 'Sumar Arroz' }))
    expect(within(article).getByText(/36,00/)).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Restar Arroz' }))
    await userEvent.click(screen.getByRole('button', { name: 'Restar Arroz' }))
    expect(within(article).getByText(/22,00/)).toBeVisible()
    expect(within(article).queryByText(/c\/u desde/)).not.toBeInTheDocument()
    expect(stored()[0]?.quantityThreshold).toEqual({ minimumQuantity: 3, unitPriceCents: 800 })
  })

  it('keeps missing and unavailable lines with their notes and options until explicitly removed', async () => {
    mocks.menu = fixture([])
    const view = render(app())
    expect(await screen.findByText(/Este producto ya no está en el menú/)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Continuar' })).toBeDisabled()
    expect(stored()[0]?.notes).toBe(line.notes)
    expect(stored()[0]?.selectedOptions).toEqual(line.selectedOptions)
    mocks.menu = fixture([{ ...product, available: false }]); view.rerender(app())
    expect(await screen.findByText(/no está disponible en este momento/)).toBeVisible()
    expect(stored()).toHaveLength(1)
    await userEvent.click(screen.getByRole('button', { name: 'Quitar Arroz' }))
    expect(await screen.findByText('El carrito está vacío')).toBeVisible()
    expect(stored()).toEqual([])
  })

  it('requires explicit removal of an obsolete option and saves a replacement without losing notes or quantity', async () => {
    const old = { ...line, selectedOptions: [{ ...line.selectedOptions[0]!, id: '40000000-0000-4000-8000-000000000001', name: 'Blanco' }] }
    localStorage.setItem('mozzi:cart:mozzi', JSON.stringify([old]))
    render(app())
    expect(await screen.findByText(/La opción «Blanco» ya no está disponible/)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Continuar' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Editar detalles de Arroz' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByLabelText('Observaciones para este producto')).toHaveValue(line.notes)
    await userEvent.click(within(dialog).getByRole('button', { name: /Guardar cambios/ }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('quitá explícitamente')
    expect(stored()[0]?.selectedOptions[0]?.name).toBe('Blanco')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Quitar Blanco' }))
    await userEvent.click(within(dialog).getByLabelText(/Integral/))
    await userEvent.click(within(dialog).getByRole('button', { name: /Guardar cambios/ }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(stored()[0]?.quantity).toBe(2)
    expect(stored()[0]?.notes).toBe(line.notes)
    expect(stored()[0]?.selectedOptions.map(option => option.id)).toEqual([OPTION])
    await userEvent.click(screen.getByRole('link', { name: 'Continuar' }))
    expect(await screen.findByText('Checkout habilitado')).toBeVisible()
  })

  it('updates prices without changing choices and blocks while the refreshed menu is pending', async () => {
    const view = render(app()); await screen.findByRole('link', { name: 'Continuar' })
    mocks.fetching = true; view.rerender(app())
    expect(screen.getByRole('button', { name: 'Continuar' })).toBeDisabled()
    mocks.fetching = false; mocks.menu = fixture([{ ...product, basePriceCents: 1800 }]); view.rerender(app())
    await waitFor(() => expect(stored()[0]?.unitPriceCents).toBe(1800))
    expect(stored()[0]?.notes).toBe(line.notes)
    expect(stored()[0]?.selectedOptions).toEqual(line.selectedOptions)
    expect(screen.getByRole('link', { name: 'Continuar' })).toBeVisible()
  })

  it('detects changed group minimum and maximum without mutating the original selection', () => {
    const before = structuredClone(line)
    expect(validateCartLine({ ...line, selectedOptions: [] }, product).map(issue => issue.code)).toContain('group_minimum')
    const limited = { ...product, optionGroups: [{ ...product.optionGroups[0]!, required: false, minSelect: 0, maxSelect: 0 }] }
    expect(validateCartLine(line, limited).map(issue => issue.code)).toContain('group_maximum')
    expect(line).toEqual(before)
  })

  it('expires a scheduled promotion after a successful refresh even when menu data is structurally unchanged', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-24T12:00:00Z'))
    mocks.menu = fixture([{ ...product, promotionalPriceCents: 500, promotionEndsAt: '2026-10-24T12:01:00Z' }])
    const view = render(app())
    await waitFor(() => expect(stored()[0]?.unitPriceCents).toBe(500))
    vi.setSystemTime(new Date('2026-10-24T12:02:00Z'))
    mocks.updatedAt = 2
    view.rerender(app())
    await waitFor(() => expect(stored()[0]?.unitPriceCents).toBe(1000))
    expect(screen.getByText(/Cambió el precio de Arroz/)).toBeVisible()
    expect(stored()[0]?.notes).toBe(line.notes)
    expect(stored()[0]?.selectedOptions).toEqual(line.selectedOptions)
  })

  it('lets a store customer change a variant from the cart while preserving quantity and notes', async () => {
    const family = { id: '50000000-0000-4000-8000-000000000001', name: 'Funda', description: '', imagePath: null, axes: ['Color'] }
    const black: PublicProduct = { ...product, name: 'Negro', family, variantAttributes: { Color: 'Negro' }, optionGroups: [] }
    const blue: PublicProduct = { ...black, id: '50000000-0000-4000-8000-000000000002', name: 'Azul', basePriceCents: 1500, variantAttributes: { Color: 'Azul' } }
    mocks.menu = fixture([black])
    mocks.groupProducts = [black, blue]
    mocks.menu.restaurant.channel = 'store'
    localStorage.setItem('mozzi:cart:store:mozzi', JSON.stringify([{ ...line, productName: 'Funda · Negro', selectedOptions: [] }]))
    render(<QueryClientProvider client={queryClient}><MemoryRouter initialEntries={['/t/mozzi/carrito']}><CartProvider><Routes><Route path="/t/:restaurantSlug/carrito" element={<CartPage />} /></Routes></CartProvider></MemoryRouter></QueryClientProvider>)
    await userEvent.click(await screen.findByRole('button', { name: /Editar Funda/ }))
    const selector = screen.getByLabelText('Elegí tu variante')
    expect(within(selector).getAllByRole('option')).toHaveLength(2)
    await userEvent.click(screen.getByRole('button', { name: 'Sumar uno' }))
    await userEvent.clear(screen.getByLabelText('Observaciones para este producto'))
    await userEvent.type(screen.getByLabelText('Observaciones para este producto'), 'Para regalo')
    await userEvent.selectOptions(selector, blue.id)
    expect(screen.getByLabelText('Observaciones para este producto')).toHaveValue('Para regalo')
    await userEvent.click(screen.getByRole('button', { name: /Guardar cambios/ }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    const saved: CartLine[] = JSON.parse(localStorage.getItem('mozzi:cart:store:mozzi')!)
    expect(saved[0]).toMatchObject({ productId: blue.id, quantity: 3, notes: 'Para regalo', unitPriceCents: 1500 })
    expect(saved[0]?.productName).toContain('Azul')
    expect(stored()).toEqual([line])
  })

  it('shows unsaved quantities and keeps the in-memory cart if browser storage fills up', async () => {
    mocks.menu.restaurant.channel = 'store'
    mocks.menu.restaurant.maxOrderUnits = 900
    localStorage.setItem('mozzi:cart:store:mozzi', JSON.stringify([{ ...line, quantity: 898 }]))
    render(app('/t'))
    const add = await screen.findByRole('button', { name: 'Sumar Arroz' })
    const writes = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('QuotaExceededError') })
    try {
      await userEvent.click(add)
      expect(await screen.findByText(/No pudimos guardar los cambios en este dispositivo/)).toBeVisible()
      expect(screen.getByText('899')).toBeVisible()
    } finally {
      writes.mockRestore()
    }
    await userEvent.click(add)
    expect(screen.queryByText(/No pudimos guardar los cambios en este dispositivo/)).toBeNull()
    expect(screen.getByText('900')).toBeVisible()
    expect(add).toBeDisabled()
    const saved: CartLine[] = JSON.parse(localStorage.getItem('mozzi:cart:store:mozzi')!)
    expect(saved.reduce((units, item) => units + item.quantity, 0)).toBe(900)
  })

  it.each([
    { count: 101, quantities: [1], message: 'Tenés 101 renglones y 101 unidades.' },
    { count: 2, quantities: [1, 100], message: 'Tenés 2 renglones y 101 unidades.' },
  ])('explains how to adjust a store cart past its limit ($message)', async ({ count, quantities, message }) => {
    mocks.menu.restaurant.channel = 'store'
    const lines = Array.from({ length: count }, (_, index) => ({
      ...line,
      key: crypto.randomUUID(),
      notes: `Preparación ${index + 1}`,
      quantity: quantities[index] ?? 1,
    }))
    localStorage.setItem('mozzi:cart:store:mozzi', JSON.stringify(lines))
    render(app('/t'))

    expect(await screen.findByText('Hasta 100 unidades en total por pedido.')).toBeVisible()
    expect(screen.getByText(new RegExp(message))).toHaveTextContent('Reducí cantidades o quitá renglones para continuar.')
    expect(screen.getByRole('button', { name: 'Continuar' })).toBeDisabled()
    await userEvent.click(screen.getAllByRole('button', { name: 'Quitar Arroz' })[0]!)
    expect(await screen.findByRole('link', { name: 'Continuar' })).toBeVisible()
    expect(screen.queryByText(new RegExp(message))).not.toBeInTheDocument()
  })
})
