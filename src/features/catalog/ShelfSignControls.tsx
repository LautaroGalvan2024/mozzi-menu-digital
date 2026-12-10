import { useQuery } from '@tanstack/react-query'
import { Printer } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { downloadBlob } from '../../lib/download'
import { formatMoney } from '../../lib/money'
import { queryKeys } from '../../lib/queryKeys'
import { usePromotionBoundary } from '../../lib/usePromotionBoundary'
import type { RestaurantRow } from '../restaurants/useRestaurant'
import { pageSize } from './bulk-prices-api'
import { PricePagination } from './PriceProductSelection'
import { loadShelfSignCatalog, loadShelfSignProducts } from './shelf-sign-data'
import { shelfSignPrices, type ShelfSignProduct } from './shelf-sign-pricing'
import './bulk-prices.css'

const emptyProducts: readonly ShelfSignProduct[] = []

function searchText(value: string) {
  return value.trim().normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
}

function useShelfSignDownload(restaurant: RestaurantRow) {
  const request = useRef<AbortController | null>(null)
  const [progress, setProgress] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => () => request.current?.abort(), [])

  async function download(ids: readonly string[], batch = false) {
    if (ids.length === 0 || request.current) return
    const controller = new AbortController()
    request.current = controller
    const { signal } = controller
    setProgress('Consultando precios…')
    setMessage(null)
    setError(null)

    try {
      const [products, { createShelfSignsPdf }] = await Promise.all([
        loadShelfSignProducts(restaurant.id, ids, signal),
        import('./shelf-sign-pdf'),
      ])
      signal.throwIfAborted()
      setProgress('Preparando el PDF…')
      const pdf = await createShelfSignsPdf(products, {
        tradeName: restaurant.trade_name,
        logoPath: restaurant.logo_path,
        currencyCode: restaurant.currency_code,
        locale: restaurant.locale,
      }, (current, total) => {
        if (!signal.aborted) setProgress(`Preparando el PDF… ${current} de ${total}`)
      }, signal)
      signal.throwIfAborted()
      const prefix = batch ? 'carteles-gondola' : 'cartel-gondola'
      downloadBlob(pdf, `${prefix}-${restaurant.slug}.pdf`)
      setMessage('PDF listo para imprimir.')
    } catch (failure) {
      if (!signal.aborted) setError(failure instanceof Error ? failure.message : 'No se pudo preparar el PDF.')
    } finally {
      request.current = null
      if (!signal.aborted) setProgress(null)
    }
  }

  return { download, progress, message, error }
}

export function ShelfSignDownloadButton({ productId, restaurant }: { productId: string; restaurant: RestaurantRow }) {
  const { download, progress, message, error } = useShelfSignDownload(restaurant)

  return <div>
    <button className="button-secondary" type="button" disabled={progress !== null} title="Usa los datos guardados del producto" onClick={() => void download([productId])}>
      <Printer className="h-4 w-4" aria-hidden />
      {progress ? 'Preparando cartel…' : 'Descargar cartel de góndola'}
    </button>
    {message ? <p className="mt-1 text-sm" role="status">{message}</p> : null}
    {error ? <p className="mt-1 text-sm text-red-700" role="alert">{error}</p> : null}
  </div>
}

export function ShelfSignSelectionDialog({ restaurant, initialSearch, onClose }: {
  restaurant: RestaurantRow
  initialSearch: string
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const titleId = useId()
  const descriptionId = useId()
  const [search, setSearch] = useState(initialSearch)
  const [offersOnly, setOffersOnly] = useState(false)
  const [selection, setSelection] = useState(new Set<string>())
  const [page, setPage] = useState(0)
  const { download, progress, message, error } = useShelfSignDownload(restaurant)
  const catalog = useQuery({
    queryKey: [...queryKeys.products(restaurant.id), 'shelf-signs'],
    queryFn: ({ signal }) => loadShelfSignCatalog(restaurant.id, signal),
  })
  const products = catalog.data ?? emptyProducts
  const pricingTime = usePromotionBoundary(products)
  const rows = useMemo(() => {
    const now = new Date(pricingTime)
    const collator = new Intl.Collator(restaurant.locale, { numeric: true, sensitivity: 'base' })
    return products.map(product => {
      const prices = shelfSignPrices(product, now)
      return {
        product,
        match: searchText(`${product.name} ${product.code}`),
        currentPrice: prices.currentUnitPriceCents,
        hasOffer: prices.currentUnitPriceCents < prices.normalPriceCents || prices.threshold !== null || prices.bundles.length > 0,
      }
    }).sort((left, right) => collator.compare(left.product.name, right.product.name) || left.product.id.localeCompare(right.product.id))
  }, [pricingTime, products, restaurant.locale])
  const term = searchText(search)
  const filtered = useMemo(() => rows.filter(row => row.match.includes(term) && (!offersOnly || row.hasOffer)), [offersOnly, rows, term])
  const visiblePage = Math.min(page, Math.max(0, Math.ceil(filtered.length / pageSize) - 1))
  const visibleRows = filtered.slice(visiblePage * pageSize, (visiblePage + 1) * pageSize)
  const selectedCount = selection.size
  const sheetCount = Math.ceil(selectedCount / 2)

  useEffect(() => {
    const element = dialog.current
    const trigger = document.activeElement
    if (!element) return
    if (typeof element.showModal === 'function') element.showModal()
    else element.open = true
    searchInput.current?.focus()
    return () => {
      if (element.open && typeof element.close === 'function') element.close()
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus()
    }
  }, [])

  function updateSelection(ids: readonly string[], checked: boolean) {
    setSelection(previous => {
      const next = new Set(previous)
      for (const id of ids) {
        if (checked) next.add(id)
        else next.delete(id)
      }
      return next
    })
  }

  return <dialog
    ref={dialog}
    className="admin-confirm-dialog shelf-sign-dialog"
    aria-labelledby={titleId}
    aria-describedby={descriptionId}
    onCancel={event => { event.preventDefault(); onClose() }}
  >
    <div className="admin-confirm-content shelf-sign-content">
      <h2 id={titleId}>Impresión para góndola</h2>
      <p id={descriptionId}>Marcá los productos para descargar hasta dos carteles por hoja A4 vertical.</p>
      <fieldset className="shelf-sign-picker" disabled={progress !== null}>
        <div className="shelf-sign-filters">
          <label className="field">
            <span>Buscar por nombre o código</span>
            <input ref={searchInput} type="search" value={search} onChange={event => { setSearch(event.target.value); setPage(0) }} />
          </label>
          <label className="shelf-sign-offers">
            <input type="checkbox" checked={offersOnly} onChange={event => { setOffersOnly(event.target.checked); setPage(0) }} />
            Solo ofertas
          </label>
        </div>
        {catalog.isPending ? <p role="status">Cargando productos…</p> : null}
        {catalog.isError ? <p className="form-error" role="alert">No se pudieron cargar los productos. <button type="button" onClick={() => void catalog.refetch()}>Reintentar</button></p> : null}
        {catalog.isSuccess ? <>
          <div className="bulk-price-group-actions">
            <button className="button-secondary" type="button" disabled={!filtered.some(row => !selection.has(row.product.id))}
              onClick={() => updateSelection(filtered.map(row => row.product.id), true)}>Seleccionar todos los resultados</button>
            {selectedCount > 0 ? <button className="button-secondary" type="button" onClick={() => setSelection(new Set())}>Limpiar selección</button> : null}
          </div>
          {visibleRows.length ? <div className="bulk-price-select-list shelf-sign-results" aria-label="Productos para imprimir">
            {visibleRows.map(({ product, currentPrice, hasOffer }) => <label className="bulk-price-select-row" key={product.id}>
              <input type="checkbox" aria-label={`Seleccionar ${product.name} (${product.code})`} checked={selection.has(product.id)}
                onChange={event => updateSelection([product.id], event.target.checked)} />
              <span><strong>{product.name}</strong><small>{product.code}{hasOffer ? ' · Con oferta' : ''}</small></span>
              <span>{formatMoney(currentPrice, restaurant.currency_code, restaurant.locale)}</span>
            </label>)}
          </div> : <p>No se encontraron productos con estos filtros.</p>}
          <PricePagination page={visiblePage} total={filtered.length} onPage={setPage} label="Páginas de productos para góndola" />
        </> : null}
      </fieldset>
      <p className="text-sm" role="status">
        {selectedCount} {selectedCount === 1 ? 'producto seleccionado' : 'productos seleccionados'}
        {sheetCount > 0 ? ` · ${sheetCount} ${sheetCount === 1 ? 'hoja A4' : 'hojas A4'}` : ''}
      </p>
      {progress || message ? <p className="text-sm" role="status">{progress ?? message}</p> : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
    </div>
    <footer className="admin-confirm-actions">
      <button className="button-secondary" type="button" onClick={onClose}>Cerrar</button>
      <button className="button-primary" type="button" disabled={selectedCount === 0 || progress !== null}
        onClick={() => void download([...selection], true)}>
        <Printer className="h-4 w-4" aria-hidden />Descargar PDF
      </button>
    </footer>
  </dialog>
}
