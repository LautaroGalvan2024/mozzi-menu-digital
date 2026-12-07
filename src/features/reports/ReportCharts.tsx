import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { formatMoney } from '../../lib/money'
import { formatRange, type DeliveryReport } from './reportData'

export function AmountChart({ report, currency, locale }: {
  report: DeliveryReport; currency: string; locale: string
}) {
  const points = report.series.filter(point => point.currency === currency)
  const amounts = points.map(point => Number(point.amountCents) / 100)
  const largest = Math.max(0, ...amounts)
  const magnitude = 10 ** Math.floor(Math.log10(largest || 1))
  const ceiling = Math.ceil(largest / magnitude / 2) * magnitude * 2
  const formatter = new Intl.NumberFormat(locale, { notation: 'compact', compactDisplay: 'long', maximumFractionDigits: 2 })
  const [selected, setSelected] = useState<number | null>(null)
  const point = selected === null ? null : points[selected]
  const period = report.bucket === 'day' ? 'día' : 'semana'
  const tickCount = Math.min(4, points.length)
  const ticks = Array.from({ length: tickCount }, (_, i) => Math.round(i * (points.length - 1) / Math.max(1, tickCount - 1)))

  return <section className="surface-card report-panel report-trend" aria-labelledby="report-trend-title">
    <div className="report-panel-heading">
      <div><h2 id="report-trend-title">Evolución del importe entregado</h2>
        <p>Importe por {period} · {currency}</p></div>
    </div>
    {points.length === 0 ? <div className="report-empty">Sin entregas en {currency} para este período.</div> : <>
      <div className="report-chart" aria-hidden="true" onMouseLeave={() => setSelected(null)}>
        <div className="report-axis">
          <span>{ceiling > 0 ? formatter.format(ceiling) : ''}</span>
          <span>{ceiling > 0 ? formatter.format(ceiling / 2) : ''}</span>
          <span>0</span>
        </div>
        <div className="report-plot">
          <div className="report-gridlines"><i /><i /><i /></div>
          <div className="report-columns">
            {points.map((bucket, index) => <div key={bucket.from}
              className="report-column" data-active={index === selected}
              onPointerEnter={() => setSelected(index)} onPointerDown={() => setSelected(index)}>
              <div style={{ height: `${ceiling > 0 ? (amounts[index] ?? 0) / ceiling * 100 : 0}%` }} />
            </div>)}
          </div>
          {point && <div className="report-tooltip">
            <span>{formatRange(point, locale)}</span><strong>{formatMoney(point.amountCents, currency, locale)}</strong>
          </div>}
        </div>
        <div className="report-x-axis" data-dense={points.length > 12} style={{ gridTemplateColumns: `repeat(${points.length}, minmax(0, 1fr))` }}>
          {ticks.map(i => <span key={i} style={{ gridColumn: i + 1 }}>{formatRange({ from: points[i]!.from, to: points[i]!.from }, locale)}</span>)}
        </div>
      </div>
      <details className="report-chart-values">
        <summary>Ver importes por {period}<ChevronDown size={14} aria-hidden /></summary>
        <table className="data-table"><caption className="sr-only">Evolución del importe entregado en {currency}</caption>
          <thead><tr><th scope="col">Período</th><th scope="col">Importe entregado</th></tr></thead>
          <tbody>{points.map(bucket => <tr key={bucket.from}><th scope="row">{formatRange(bucket, locale, true)}</th>
            <td>{formatMoney(bucket.amountCents, currency, locale)}</td></tr>)}</tbody>
        </table>
      </details>
    </>}
  </section>
}

export function ProductRanking({ products, locale }: {
  products: DeliveryReport['products']; locale: string
}) {
  const [expanded, setExpanded] = useState(false)
  const rows = expanded ? products : products.slice(0, 5)
  const maximum = products[0]?.units ?? 0
  return <section className="surface-card report-panel report-ranking" aria-labelledby="report-ranking-title">
    <div className="report-panel-heading"><div><h2 id="report-ranking-title">Productos más entregados</h2>
      <p>Ranking por unidades entregadas</p></div></div>
    {rows.length ? <ol className="report-products">
      {rows.map((product, index) => {
        const variant = Object.entries(product.variant).map(([label, value]) => `${label}: ${value}`).join(' · ')
        return <li key={`${product.name}-${product.sku}-${variant}-${index}`}>
          <span aria-hidden="true" className="report-position">{String(index + 1).padStart(2, '0')}</span>
          <div className="report-product"><div className="report-product-heading">
            <strong>{product.name}</strong><span>{product.units.toLocaleString(locale)} <small>ud.</small></span>
          </div>
            {(variant || product.sku) && <p>{[variant, product.sku && `SKU ${product.sku}`].filter(Boolean).join(' · ')}</p>}
            <div className="report-ranking-track" aria-hidden="true"><i style={{ width: `${maximum ? product.units / maximum * 100 : 0}%` }} /></div>
          </div>
        </li>
      })}
    </ol> : <div className="report-empty">Sin unidades de productos entregadas en este período.</div>}
    {products.length > 5 && <button type="button" className="button-quiet report-ranking-more"
      aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? 'Mostrar menos' : `Ver los ${products.length} productos`}<ChevronDown size={14} aria-hidden />
    </button>}
  </section>
}
