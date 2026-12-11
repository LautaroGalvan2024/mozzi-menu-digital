import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { downloadBlob } from '../../lib/download'
import { currentProductPrice } from '../../lib/money'
import type { RestaurantRow } from '../restaurants/useRestaurant'
import { ShelfSignDownloadButton, ShelfSignSelectionDialog } from './ShelfSignControls'
import { loadShelfSignCatalog, loadShelfSignProducts } from './shelf-sign-data'
import { createShelfSignsPdf } from './shelf-sign-pdf'
import type { ShelfSignProduct } from './shelf-sign-pricing'

vi.mock(import('../../lib/download'), () => ({ downloadBlob: vi.fn() }))
vi.mock(import('./shelf-sign-data'), () => ({ loadShelfSignCatalog: vi.fn(), loadShelfSignProducts: vi.fn() }))
vi.mock(import('./shelf-sign-pdf'), () => ({ createShelfSignsPdf: vi.fn() }))
vi.mock(import('./ShelfSignPreview'), () => ({
  ShelfSignPreview: ({ pdf, onReady }) => (
    <button type="button" onClick={() => onReady?.(pdf)}>Mostrar página de prueba</button>
  ),
}))

const initialTime = Date.parse('2026-12-11T12:00:00Z')
const restaurant = {
  id: 'shop', slug: 'comercio', trade_name: 'El Comercio', logo_path: null, currency_code: 'ARS', locale: 'es-AR',
} as RestaurantRow

function product(id: string, offerStartsIn: number | null, offerEndsIn: number): ShelfSignProduct {
  return {
    id, name: id, code: id, imagePath: null, basePriceCents: 100_000, promotionalPriceCents: 75_000,
    promotionStartsAt: offerStartsIn === null ? null : new Date(initialTime + offerStartsIn).toISOString(),
    promotionEndsAt: new Date(initialTime + offerEndsIn).toISOString(), quantityPrices: [], quantityThreshold: null,
  }
}

function show(singleProduct?: ShelfSignProduct) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}>
    {singleProduct ? <ShelfSignDownloadButton productId={singleProduct.id} restaurant={restaurant} /> :
      <ShelfSignSelectionDialog restaurant={restaurant} onClose={vi.fn()} />}
  </QueryClientProvider>)
  if (singleProduct) fireEvent.click(screen.getByRole('button', { name: 'Descargar cartel de góndola' }))
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
    await vi.dynamicImportSettled()
    await vi.advanceTimersByTimeAsync(1)
  })
}

function review() {
  fireEvent.click(screen.getByRole('button', { name: 'Mostrar página de prueba' }))
}

const download = () => screen.getByRole('button', { name: 'Descargar PDF' })
const print = () => screen.getByRole('button', { name: 'Abrir para imprimir' })
const refresh = () => screen.getByRole('button', { name: 'Actualizar vista previa' })

describe('shelf sign promotion validity', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(initialTime)
    vi.resetAllMocks()
    vi.mocked(createShelfSignsPdf).mockImplementation(async (products, _shop, _progress, _signal, _density, now) =>
      new Blob(products.map(entry => String(currentProductPrice(entry, now)))),
    )
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('blocks a single-product download after waking before the expiry timer runs', async () => {
    const item = product('Aceite', null, 1000)
    vi.mocked(loadShelfSignProducts).mockResolvedValue([item])
    show(item)
    await advance(25)
    review()
    expect(download()).toBeEnabled()

    vi.setSystemTime(initialTime + 1200)
    fireEvent.click(download())
    expect(downloadBlob).not.toHaveBeenCalled()
    expect(download()).toBeDisabled()
    expect(print()).toBeDisabled()
    expect(screen.getByRole('alert')).toHaveTextContent('Cambió la vigencia de una oferta seleccionada.')
    expect(loadShelfSignCatalog).not.toHaveBeenCalled()
    expect(loadShelfSignProducts).toHaveBeenCalledTimes(1)

    fireEvent.click(refresh())
    expect(download()).toBeDisabled()
    await advance(25)
    expect(download()).toBeDisabled()
    review()
    expect(print()).toBeEnabled()
    fireEvent.click(download())
    const freshBlob = await vi.mocked(createShelfSignsPdf).mock.results[1]?.value
    expect(downloadBlob).toHaveBeenCalledWith(freshBlob, 'cartel-gondola-comercio.pdf')
    const pricedAt = vi.mocked(createShelfSignsPdf).mock.lastCall?.[5]
    expect(currentProductPrice(item, pricedAt)).toBe(item.basePriceCents)
    expect(loadShelfSignProducts).toHaveBeenCalledTimes(2)
  })

  it('ignores unrelated products and requires a new review at each selected bulk price change', async () => {
    const selected = product('Aceite', 1000, 2000)
    const notSelected = product('Harina', null, 500)
    vi.mocked(loadShelfSignCatalog).mockResolvedValue([selected, notSelected])
    vi.mocked(loadShelfSignProducts).mockResolvedValue([selected])
    show()
    await advance(25)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Seleccionar Aceite (Aceite)' }))
    await advance(250)
    await advance(25)
    review()
    expect(download()).toBeEnabled()

    await advance(300)
    expect(download()).toBeEnabled()
    expect(loadShelfSignProducts).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alert')).toBeNull()

    await advance(500)
    expect(print()).toBeDisabled()
    expect(download()).toBeDisabled()
    expect(loadShelfSignProducts).toHaveBeenCalledTimes(1)
    fireEvent.click(refresh())
    await advance(25)
    review()
    expect(download()).toBeEnabled()
    const pricedAt = vi.mocked(createShelfSignsPdf).mock.lastCall?.[5]
    expect(currentProductPrice(selected, pricedAt)).toBe(selected.promotionalPriceCents)

    await advance(1000)
    expect(download()).toBeDisabled()
    expect(refresh()).toBeEnabled()
    expect(loadShelfSignProducts).toHaveBeenCalledTimes(2)
  })

  it('does not release an updated PDF if another selected price boundary passed during rendering', async () => {
    const item = product('Aceite', 1000, 1200)
    vi.mocked(loadShelfSignProducts).mockResolvedValue([item])
    show(item)
    await advance(25)
    review()
    expect(print()).toBeEnabled()

    await advance(1000)
    expect(print()).toBeDisabled()
    let completePdf!: (pdf: Blob) => void
    const pending = new Promise<Blob>(resolve => { completePdf = resolve })
    vi.mocked(createShelfSignsPdf).mockReturnValueOnce(pending)
    fireEvent.click(refresh())
    await advance(25)
    await advance(200)
    await act(async () => { completePdf(new Blob(['Expired offer'])) })
    await advance(10)
    review()
    expect(download()).toBeDisabled()
    expect(print()).toBeDisabled()
    expect(refresh()).toBeEnabled()

    fireEvent.click(refresh())
    await advance(25)
    review()
    expect(download()).toBeEnabled()
    expect(loadShelfSignProducts).toHaveBeenCalledTimes(3)
  })

  it('keeps an expired preview blocked when fresh product data is unavailable', async () => {
    const item = product('Aceite', null, 1000)
    vi.mocked(loadShelfSignProducts).mockResolvedValue([item])
    show(item)
    await advance(25)
    review()
    await advance(1000)

    vi.mocked(loadShelfSignProducts).mockRejectedValueOnce(new Error('No se pudo cargar el producto.'))
    fireEvent.click(refresh())
    await advance(25)
    expect(screen.getByText('No se pudo actualizar la vista previa. Volvé a intentar.')).toBeVisible()
    expect(download()).toBeDisabled()
    expect(print()).toBeDisabled()

    fireEvent.click(refresh())
    await advance(25)
    review()
    expect(download()).toBeEnabled()
  })
})
