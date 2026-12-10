import { useQuery } from '@tanstack/react-query'
import { Printer } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { downloadBlob } from '../../lib/download'
import { formatMoney } from '../../lib/money'
import { queryKeys } from '../../lib/queryKeys'
import { useDebouncedValue } from '../../lib/useDebouncedValue'
import { usePromotionBoundary } from '../../lib/usePromotionBoundary'
import type { RestaurantRow } from '../restaurants/useRestaurant'
import { pageSize } from './bulk-prices-api'
import { PricePagination } from './PriceProductSelection'
import { loadShelfSignCatalog, loadShelfSignProducts } from './shelf-sign-data'
import type { ShelfSignDensity } from './shelf-sign-pdf'
import { shelfSignPrices, type ShelfSignProduct } from './shelf-sign-pricing'
import { ShelfSignPreview } from './ShelfSignPreview'
import './bulk-prices.css'

const emptyProducts: readonly ShelfSignProduct[] = []
const densities = [2, 3, 4, 6] as const

function searchText(value: string) {
  return value.trim().normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
}

export function ShelfSignDownloadButton({ productId, restaurant }: { productId: string; restaurant: RestaurantRow }) {
  const [open, setOpen] = useState(false)
  return <>
    <button className="button-secondary" type="button" aria-haspopup="dialog" title="Usa los datos guardados del producto" onClick={() => setOpen(true)}>
      <Printer className="h-4 w-4" aria-hidden />
      Descargar cartel de góndola
    </button>
    {open ? <ShelfSignSelectionDialog productId={productId} restaurant={restaurant} onClose={() => setOpen(false)} /> : null}
  </>
}

export function ShelfSignSelectionDialog({ restaurant, initialSearch = '', onClose, productId }: {
  restaurant: RestaurantRow
  initialSearch?: string
  onClose: () => void
  productId?: string
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const densityInput = useRef<HTMLSelectElement>(null)
  const titleId = useId()
  const descriptionId = useId()
  const densityHintId = useId()
  const [search, setSearch] = useState(initialSearch)
  const [offersOnly, setOffersOnly] = useState(false)
  const [selection, setSelection] = useState(() => new Set(productId ? [productId] : []))
  const [page, setPage] = useState(0)
  const [productsPerPage, setProductsPerPage] = useState<ShelfSignDensity>(2)
  const [previewedPdf, setPreviewedPdf] = useState<Blob | null>(null)
  const request = useMemo(() => ({ ids: [...selection], productsPerPage }), [selection, productsPerPage])
  const settledRequest = useDebouncedValue(request, 180)
  const requestIsCurrent = request === settledRequest
  const catalog = useQuery({
    queryKey: [...queryKeys.products(restaurant.id), 'shelf-signs'],
    queryFn: ({ signal }) => loadShelfSignCatalog(restaurant.id, signal),
    enabled: !productId,
  })
  const pdfQuery = useQuery({
    queryKey: ['shelf-sign-preview', restaurant.id, settledRequest],
    enabled: requestIsCurrent && settledRequest.ids.length > 0,
    retry: false,
    gcTime: 0,
    staleTime: Infinity,
    queryFn: async ({ signal }) => {
      const [products, { createShelfSignsPdf }] = await Promise.all([
        loadShelfSignProducts(restaurant.id, settledRequest.ids, signal),
        import('./shelf-sign-pdf'),
      ])
      return createShelfSignsPdf(products, {
        tradeName: restaurant.trade_name,
        logoPath: restaurant.logo_path,
        currencyCode: restaurant.currency_code,
        locale: restaurant.locale,
      }, undefined, signal, settledRequest.productsPerPage)
    },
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
  const sheetCount = Math.ceil(selectedCount / productsPerPage)
  const pdf = requestIsCurrent ? pdfQuery.data : undefined
  const readyPdf = pdf === previewedPdf ? pdf : undefined

  useEffect(() => {
    const element = dialog.current
    const trigger = document.activeElement
    if (!element) return
    if (typeof element.showModal === 'function') element.showModal()
    else element.open = true
    const initialFocus = searchInput.current ?? densityInput.current
    initialFocus?.focus()
    return () => {
      if (element.open && typeof element.close === 'function') element.close()
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus()
    }
  }, [])

  function updateSelection(ids: readonly string[], checked: boolean) {
    setPreviewedPdf(null)
    setSelection(previous => {
      const next = new Set(previous)
      for (const id of ids) {
        if (checked) next.add(id)
        else next.delete(id)
      }
      return next
    })
  }

  function openForPrinting(pdf: Blob) {
    const url = URL.createObjectURL(pdf)
    const link = window.document.createElement('a')
    link.href = url
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }

  return <dialog
    ref={dialog}
    className={`admin-confirm-dialog shelf-sign-dialog${productId ? ' shelf-sign-dialog-single' : ''}`}
    aria-labelledby={titleId}
    aria-describedby={descriptionId}
    onCancel={event => { event.preventDefault(); onClose() }}
  >
    <div className="admin-confirm-content shelf-sign-content">
      <h2 id={titleId}>Impresión para góndola</h2>
      <p id={descriptionId}>{productId ? 'Revisá el cartel antes de descargarlo o imprimirlo.' : 'Marcá los productos y revisá cómo quedan en una hoja A4 vertical.'}</p>
      <div className="shelf-sign-workspace">
        {!productId ? <fieldset className="shelf-sign-picker">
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
              {selectedCount > 0 ? <button className="button-secondary" type="button" onClick={() => { setPreviewedPdf(null); setSelection(new Set()) }}>Limpiar selección</button> : null}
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
        </fieldset> : null}
        <div className="shelf-sign-output">
          <label className="field shelf-sign-density">
            <span>Productos por hoja</span>
            <select ref={densityInput} aria-describedby={densityHintId} value={productsPerPage} onChange={event => {
              const density = densities.find(value => String(value) === event.target.value)
              if (density && density !== productsPerPage) {
                setPreviewedPdf(null)
                setProductsPerPage(density)
              }
            }}>
              {densities.map(density => <option key={density} value={density}>{density}</option>)}
            </select>
          </label>
          <p id={densityHintId} className="text-sm">Todos los carteles mantienen la misma medida.</p>
          <p className="text-sm" role="status">
            {selectedCount} {selectedCount === 1 ? 'producto seleccionado' : 'productos seleccionados'}
            {sheetCount > 0 ? ` · ${sheetCount} ${sheetCount === 1 ? 'hoja A4' : 'hojas A4'}` : ''}
          </p>
          {pdf ? <ShelfSignPreview pdf={pdf} onReady={setPreviewedPdf} /> : <div className="shelf-sign-preview-placeholder">
            <h3>Vista previa A4</h3>
            {selectedCount === 0 ? <p>Seleccioná productos para ver los carteles.</p>
              : requestIsCurrent && pdfQuery.isError ? <p className="form-error" role="alert">
                {pdfQuery.error.message} <button type="button" onClick={() => void pdfQuery.refetch()}>Reintentar</button>
              </p> : <p role="status">Preparando vista previa…</p>}
          </div>}
      </div>
      </div>
    </div>
    <footer className="admin-confirm-actions">
      <button className="button-secondary" type="button" onClick={onClose}>Cerrar</button>
      <button className="button-secondary" type="button" disabled={!readyPdf} onClick={() => { if (readyPdf) openForPrinting(readyPdf) }}>Abrir para imprimir</button>
      <button className="button-primary" type="button" disabled={!readyPdf} onClick={() => {
        if (readyPdf) downloadBlob(readyPdf, `${productId ? 'cartel-gondola' : 'carteles-gondola'}-${restaurant.slug}.pdf`)
      }}>
        <Printer className="h-4 w-4" aria-hidden />Descargar PDF
      </button>
    </footer>
  </dialog>
}
