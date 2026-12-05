import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ProductsPage } from './ProductsPage'

const mocks = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }))

vi.mock('../../lib/supabase/client', () => ({ supabase: mocks }))
vi.mock('../restaurants/RestaurantScope', () => ({
  useRestaurantScope: () => ({ selected: { id: '10000000-0000-4000-8000-000000000001' } }),
}))
vi.mock('../restaurants/useRestaurant', () => ({
  useRestaurant: () => ({ data: { currency_code: 'ARS', locale: 'es-AR' }, isLoading: false, error: null }),
}))
vi.mock('./ProductFamilies', () => ({ ProductFamilies: () => <button type="button">Variantes</button> }))
vi.mock('./ProductImagesExport', () => ({ ProductImagesExport: () => <button type="button">Descargar imágenes</button> }))

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}><MemoryRouter><ProductsPage /></MemoryRouter></QueryClientProvider>)
}

describe('products command bar', () => {
  afterEach(() => { cleanup(); vi.useRealTimers() })
  beforeEach(() => {
    const request: Record<string, unknown> = {}
    for (const method of ['select', 'eq', 'is', 'order', 'range', 'abortSignal']) request[method] = () => request
    request.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [], error: null, count: 0 }).then(resolve)
    mocks.from.mockReturnValue(request)
  })

  it('shows the base price before the offer, the promotional price during it and restores the base at the end', async () => {
    const start = Date.parse('2026-11-01T10:00:00Z')
    vi.useFakeTimers()
    vi.setSystemTime(start - 1000)
    const row = { id: '30000000-0000-4000-8000-000000000001', category_id: '20000000-0000-4000-8000-000000000001',
      name: 'Funda', code: 'F-1', description: '', base_price_cents: 12000, promotional_price_cents: 6000,
      promotion_starts_at: new Date(start).toISOString(), promotion_ends_at: new Date(start + 1000).toISOString(),
      image_path: null, active: true, available: true, featured: false, sort_order: 1, categories: { name: 'Accesorios' } }
    const request = mocks.from()
    request.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [row], error: null, count: 1 }).then(resolve)
    const view = renderPage()
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    const price = () => view.container.querySelector('.catalog-product-price p')?.textContent
    expect(price()).toMatch(/120/)
    await act(async () => { await vi.advanceTimersByTimeAsync(999) })
    expect(price()).toMatch(/60/)
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(price()).toMatch(/120/)
  })

  it('groups search, count and catalog actions without the old cards', async () => {
    const user = userEvent.setup()
    const view = renderPage()
    const toolbar = await screen.findByRole('textbox', { name: 'Buscar productos' }).then(input => input.closest('.catalog-command-bar'))
    expect(toolbar).not.toBeNull()
    const controls = within(toolbar as HTMLElement)
    expect(controls.getByRole('status')).toHaveTextContent('0 productos')
    expect(controls.getByRole('link', { name: 'Nuevo producto' })).toHaveAttribute('href', '/admin/catalogo/productos/nuevo')
    expect(controls.getByRole('button', { name: 'Variantes' })).toBeInTheDocument()
    const more = controls.getByText('Más acciones').closest('summary')
    expect(more).not.toBeNull()
    await user.click(more as HTMLElement)
    expect(more?.parentElement).toHaveAttribute('open')
    expect(controls.getByRole('button', { name: 'Descargar imágenes' })).toBeInTheDocument()
    expect(view.container.querySelector('.catalog-command-bar')).toBeInTheDocument()
    expect(view.container.querySelector('.catalog-data-region')).toBeInTheDocument()
  })

  it.each(['pure de tomates', 'pure\u0301 de tomates', 'PURÉ DE TOMATES'])('sends %s to the paginated product search', async term => {
    const user = userEvent.setup()
    const row = {
      id: '30000000-0000-4000-8000-000000000001', category_id: '20000000-0000-4000-8000-000000000001',
      name: 'Puré de tomates', code: 'T-1', description: '', base_price_cents: 10000, promotional_price_cents: null,
      promotion_starts_at: null, promotion_ends_at: null, image_path: null, active: true, available: true,
      featured: false, sort_order: 1, categories: { name: 'Almacén' },
    }
    const request = {
      select: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), range: vi.fn().mockReturnThis(),
      abortSignal: vi.fn().mockResolvedValue({ data: [row], error: null, count: 51 }),
    }
    mocks.rpc.mockClear().mockReturnValue(request)

    renderPage()
    const input = await screen.findByRole('textbox', { name: 'Buscar productos' })
    await user.click(input)
    await user.paste(term)
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith('search_admin_products', {
      p_restaurant_id: '10000000-0000-4000-8000-000000000001', p_search: term.normalize('NFC'),
    }, { get: true, count: 'exact' }))
    expect(await screen.findByRole('heading', { name: 'Puré de tomates' })).toBeInTheDocument()
    expect(screen.getByText('51 productos')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Siguiente' }))
    await waitFor(() => expect(request.range).toHaveBeenCalledWith(50, 99))
  })
})
