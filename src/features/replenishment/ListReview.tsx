import { ArrowRight } from 'lucide-react'
import { difference, ListHeading, listMoney, PricingDetail, ProductIdentity } from './ListControls'
import type { ListPlan } from './plan'

export function ListReview({ plan, busy, cancel, apply }: {
  plan: ListPlan
  busy: boolean
  cancel: () => void
  apply: () => void
}) {
  if (plan.cartSubtotal === null) return null
  const money = listMoney(plan)
  const units = plan.addedUnits === 1 ? '1 unidad' : `${plan.addedUnits} unidades`
  return <>
    <ListHeading title="Revisá los cambios" description="Conservamos lo que ya tenés en el carrito. Solo sumamos lo que falta." />
    <div className="repl-layout">
      <ul className="repl-stack">
        {plan.rows.filter(row => row.added > 0).map(row =>
          <li key={row.key} className="repl-card repl-review-item">
            <ProductIdentity name={row.name} product={row.product} options={row.optionNames}>
              <span className="repl-price">{row.inCart
                ? `${row.inCart} en carrito + ${row.added} = ${row.target}`
                : `${row.added} ${row.added === 1 ? 'unidad nueva' : 'unidades nuevas'}`}</span>
              <PricingDetail row={row} />
            </ProductIdentity>
            {row.total !== null && <div className="repl-between">
              <div>
                {row.inCart > 0 && <small>En carrito · {row.inCart} por {money(row.total - row.delta)}</small>}
                <small>Ahora · {row.target} por {money(row.total)}</small>
                {row.priceChanged && <small>Al guardar · {row.item.quantity} por {money(row.previousTotal)}</small>}
              </div>
              <strong>{difference(row.delta, money)}</strong>
            </div>}
          </li>,
        )}
      </ul>
      <aside className="repl-card repl-review-summary" aria-label="Cambios en el carrito">
        <h2>Resumen</h2>
        <dl className="repl-breakdown">
          <div><dt>Carrito actual · {plan.totalUnits - plan.addedUnits} u.</dt><dd>{money(plan.cartSubtotal)}</dd></div>
          <div><dt>Lo que agregás · {plan.addedUnits} u.</dt><dd>{difference(plan.subtotal - plan.cartSubtotal, money)}</dd></div>
          <div><dt>Subtotal · {plan.totalUnits} u.</dt><dd>{money(plan.subtotal)}</dd></div>
        </dl>
        <p>El envío y los ajustes por medio de pago se muestran al finalizar.</p>
        {plan.subtotal < plan.minimum && <p className="repl-warning">
          Faltan {money(plan.minimum - plan.subtotal)} para el mínimo. Podés sumar más productos desde el carrito.
        </p>}
        <button className="repl-primary" type="button" disabled={busy || plan.blocked || !plan.addedUnits} onClick={apply}>
          {busy ? 'Revalidando…' : `Agregar ${units} al carrito`}<ArrowRight size={18} aria-hidden />
        </button>
        <button className="repl-link" type="button" disabled={busy} onClick={cancel}>Seguir revisando</button>
      </aside>
    </div>
  </>
}
