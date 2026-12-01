import { useMemo, useState } from 'react'
import { formatMoney } from '../../lib/money'
import type { RestaurantRow } from '../restaurants/useRestaurant'
import { changeLabels, pageSize, priceTargets, type PriceAction, type PricePreview, type Prices } from './bulk-prices-api'
import { PricePagination } from './PriceProductSelection'

export function describeChange(action: PriceAction, restaurant: RestaurantRow) {
  const targetName = action.target === 'bundle' ? `Pack de ${action.quantity} unidades` : priceTargets[action.target ?? 'base']
  const label = action.kind.startsWith('base_') ? `${targetName} · ${changeLabels[action.kind]}` : changeLabels[action.kind]
  if (action.value === undefined) return label
  const value = action.kind.endsWith('_percent')
    ? action.value.toLocaleString(restaurant.locale) + ' %'
    : formatMoney(action.value, restaurant.currency_code, restaurant.locale)
  return `${label} · ${value}`
}

function PricesCell({ prices, restaurant, action }: { prices: Prices; restaurant: RestaurantRow; action: PriceAction }) {
  const money = (amount: number) => formatMoney(amount, restaurant.currency_code, restaurant.locale)
  const date = (iso: string) => new Date(iso).toLocaleString(restaurant.locale, {
    timeZone: restaurant.timezone, dateStyle: 'short', timeStyle: 'short',
  })
  if (action.target) return <div className="bulk-price-values">
    <strong>{prices.quantityPriceCents == null ? 'Sin tarifa aplicable' : money(prices.quantityPriceCents)}</strong>
    {prices.quantity != null && <span>{action.target === 'bundle' ? `Total por ${prices.quantity} unidades` : `Por unidad desde ${prices.quantity} unidades`}</span>}
    <small>Habitual {money(prices.basePriceCents)}</small>
    {prices.promotionalPriceCents !== null && <small>Oferta {money(prices.promotionalPriceCents)}</small>}
  </div>
  return <div className="bulk-price-values">
    <strong>{money(prices.basePriceCents)}</strong>
    <span>{prices.promotionalPriceCents === null ? 'Sin oferta' : `Oferta ${money(prices.promotionalPriceCents)}`}</span>
    {prices.promotionalPriceCents !== null && prices.promotionStartsAt && <small>Desde {date(prices.promotionStartsAt)}</small>}
    {prices.promotionalPriceCents !== null && prices.promotionEndsAt && <small>Hasta {date(prices.promotionEndsAt)}</small>}
  </div>
}

export function BulkPriceReview({ preview, restaurant, action }: { preview: PricePreview; restaurant: RestaurantRow; action: PriceAction }) {
  const [page, setPage] = useState(0)
  const [issuesOnly, setIssuesOnly] = useState(false)
  const rows = useMemo(() => {
    const collator = new Intl.Collator(restaurant.locale, { numeric: true, sensitivity: 'base' })
    const items = issuesOnly ? preview.items.filter(row => row.error) : [...preview.items]
    return items.sort((a, b) => collator.compare(a.name, b.name) || collator.compare(a.code, b.code))
  }, [issuesOnly, preview.items, restaurant.locale])
  return <>
    <p className="bulk-price-review-count">{preview.changed} con cambios · {preview.unchanged} sin cambios{preview.invalid > 0 && ` · ${preview.invalid} para corregir`}</p>
    {preview.invalid > 0 ? <div className="form-error" role="alert">
      <p>Hay productos que requieren atención. Revisá el cambio o excluilos antes de aplicar.</p>
      <label><input type="checkbox" checked={issuesOnly} onChange={e => { setIssuesOnly(e.target.checked); setPage(0) }} /> Ver solo los productos para corregir</label>
    </div> : null}
    <div className="bulk-price-compare">
      <div className="bulk-price-compare-head" aria-hidden><span>Producto</span><span>Actual</span><span>Después del cambio</span></div>
      {rows.slice(page * pageSize, (page + 1) * pageSize).map(row => <article className="bulk-price-compare-row" key={row.id}>
        <div className="bulk-price-product"><strong>{row.name}</strong><small>{row.code}</small>{row.hasQuantityPricing && !action.target && <small>Con precio por cantidad</small>}</div>
        <div><b className="bulk-price-mobile-label">Actual</b><PricesCell prices={row.before} restaurant={restaurant} action={action} /></div>
        <div><b className="bulk-price-mobile-label">Después del cambio</b>{row.error || !row.after ? <p className="text-red-800">{row.error ?? 'Revisá este producto.'}</p> : <PricesCell prices={row.after} restaurant={restaurant} action={action} />}</div>
      </article>)}
    </div>
    <PricePagination page={page} total={rows.length} onPage={setPage} label="Páginas de revisión" />
    {action.target ? <p className="bulk-price-note">Al comprar, el carrito calcula el menor importe disponible para la cantidad elegida.</p> : null}
    {!action.target && preview.items.some(row => row.hasQuantityPricing) ? <p className="bulk-price-note">Los packs y precios por cantidad conservan sus importes. Pueden aplicar al comprar varias unidades.</p> : null}
  </>
}
