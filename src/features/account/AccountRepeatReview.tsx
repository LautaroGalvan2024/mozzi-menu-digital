import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { commercePath } from '../../lib/commerce-channel'
import { formatMoney } from '../../lib/money'
import { calculateCartLinePricing, cartLineConfigurationKey } from '../../lib/quantity-pricing'
import type { CartLine } from '../../types/domain'
import { checkPendingAttempt, commitReviewedCart } from '../cart/reviewedCart'
import { useCart } from '../cart/CartProvider'
import { ABSOLUTE_MAX_UNITS, describeOrderLimits, exceedsOrderLimits, orderLimitsFor } from '../cart/cartOrderLimits'
import { buildRepeatReview } from '../checkout/repeat-order'
import { fetchPublicProductsByIds } from '../public-menu/api'
import type { AccountRequest } from './api'

export type RepeatTarget = { actionId: string } | { habitId: string }

async function preview(request: AccountRequest, target: RepeatTarget, slug: string, basket: readonly CartLine[]) {
  checkPendingAttempt(slug)
  const units = basket.reduce((sum, line) => sum + line.quantity, 0)
  if (units > ABSOLUTE_MAX_UNITS) throw new Error('Primero reducí las cantidades en tu carrito.')
  const cartProductIds = [...new Set(basket.map(line => line.productId))]
  const source = await request({ action: 'source', ...target, cartProductIds })
  if (source.actionId !== ('habitId' in target ? target.habitId : target.actionId)) {
    throw new Error('No pudimos verificar los productos. Volvé a intentarlo.')
  }
  const limits = orderLimitsFor(source.maxOrderUnits)
  if (exceedsOrderLimits(limits, basket.length, units)) {
    throw new Error(`Primero ajustá tu carrito. ${describeOrderLimits(limits)}`)
  }
  const ids = [...new Set([...cartProductIds, ...source.items.flatMap(item => item.productId ? [item.productId] : [])])]
  const { products } = await fetchPublicProductsByIds(slug, ids, 'store')
  return buildRepeatReview(source, products, basket)
}

type Review = Awaited<ReturnType<typeof preview>>

export function AccountRepeatReview({ slug, request, target, close }: {
  slug: string
  request: AccountRequest
  target: RepeatTarget
  close: () => void
}) {
  const cart = useCart()
  const navigate = useNavigate()
  const path = commercePath(slug, 'store', '/carrito')
  const current = useRef(cart)
  useEffect(() => { current.current = cart }, [cart])
  const [review, setReview] = useState<Review>()
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  const [revision, setRevision] = useState(0)
  const ready = cart.restaurantSlug === slug && cart.channel === 'store'
  const { activateRestaurant } = cart
  useEffect(() => { activateRestaurant(slug, 'store') }, [activateRestaurant, slug])

  const active = useRef(false)
  useEffect(() => {
    if (!ready) return
    active.current = true
    let cancelled = false
    setBusy(true)
    setError('')
    void preview(request, target, slug, current.current.lines)
      .then(next => { if (!cancelled) setReview(next) })
      .catch(reason => { if (!cancelled) setError(reason.message) })
      .finally(() => { if (!cancelled) setBusy(false) })
    return () => { active.current = false; cancelled = true }
  }, [request, ready, revision, slug, target])

  async function confirm() {
    if (!review || !ready || busy || review.blocked || !review.addedUnits) return
    setBusy(true)
    setError('')
    const before = JSON.stringify(cart.lines)
    try {
      const next = await preview(request, target, slug, cart.lines)
      if (!active.current) return
      const latest = current.current
      if (before !== JSON.stringify(latest.lines) || latest.channel !== 'store' || latest.restaurantSlug !== slug) {
        setNotice('Cambió tu carrito. Revisá la nueva combinación.')
        setRevision(value => value + 1)
        return
      }
      if (JSON.stringify(next) !== JSON.stringify(review)) {
        setReview(next)
        setNotice('Actualizamos la revisión porque cambiaron los precios, los productos o la disponibilidad.')
        return
      }
      const lines = next.rows.map(({ line, inCart }) => inCart ? line : { ...line, key: crypto.randomUUID() })
      const committed = await commitReviewedCart(slug, before, lines, () => {
        const currentCart = current.current
        return active.current && currentCart.channel === 'store' && currentCart.restaurantSlug === slug ? currentCart : null
      })
      if (!active.current) return
      if (!committed) {
        setNotice('Cambió tu carrito en otra pestaña. Revisá la nueva combinación.')
        setRevision(value => value + 1)
        return
      }
      void navigate(path)
    } catch (reason) {
      if (active.current) setError(reason instanceof Error ? reason.message : 'No pudimos actualizar tu carrito.')
    } finally {
      if (active.current) setBusy(false)
    }
  }

  const money = (cents: number) => formatMoney(cents, review?.currency, review?.locale)
  const combined = !!review?.rows.some(row => row.inCart)
  return <section className="history-panel" aria-label="Revisión de la compra">
    <h2>Revisá tu carrito</h2>
    {combined && <p>Conservamos lo que ya tenés. Las cantidades incluyen los productos que vas a sumar.</p>}
    {notice && <p className="history-warning" role="status">{notice}</p>}
    {busy && !review && <p role="status">Consultando precios y disponibilidad…</p>}
    {review && <>
      {review.notices.length > 0 && <ul className="history-warning">
        {review.notices.map(({ name, reason }, index) => <li key={index}><strong>{name}</strong> · {reason}</li>)}
      </ul>}
      <ul>{review.rows.map(({ line, inCart, previousQuantity, previousTotal, total, onOffer }) => {
        const added = line.quantity - inCart
        const pricing = calculateCartLinePricing(line)
        const volume = !!pricing.appliedQuantityThreshold || !!pricing.appliedQuantityPrices.length
        return <li className="history-line" key={cartLineConfigurationKey(line)}>
          <div>
            <strong>{line.quantity} × {line.productName}</strong>
            {line.selectedOptions.length > 0 && <p>{line.selectedOptions.map(option => option.name).join(' · ')}</p>}
            {line.notes && <p>{line.notes}</p>}
            {combined && <p>{!added ? 'Ya estaba en tu carrito' : !inCart ? `Agregás ${added}` : `${inCart} en tu carrito · +${added}`}</p>}
            {previousQuantity > 0 && (previousQuantity !== line.quantity || previousTotal !== total) &&
              <p>{'habitId' in target ? 'Al guardar' : 'Antes'} · {previousQuantity} {previousQuantity === 1 ? 'unidad' : 'unidades'} por {money(previousTotal)}</p>}
            {volume ? <p className="history-offer">Precio por cantidad aplicado</p>
              : onOffer && <p className="history-offer">Oferta vigente</p>}
          </div>
          <strong>{money(total)}</strong>
        </li>
      })}</ul>
      {review.addedUnits && !review.blocked ? <>
        <div className="history-line"><strong>Subtotal actual</strong><strong>{money(review.subtotal)}</strong></div>
        {review.subtotal < review.minimum && <p>El mínimo actual es {money(review.minimum)}. Podés agregar productos en el carrito.</p>}
      </> : <p>No podemos sumar productos a tu carrito por ahora.</p>}
    </>}
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="history-actions">
      {error || review?.blocked || review?.addedUnits === 0
        ? <button type="button" className="button-primary" disabled={busy} onClick={() => setRevision(value => value + 1)}>Volver a revisar</button>
        : review && <button type="button" className="button-primary" disabled={busy || !ready} onClick={() => void confirm()}>
          {busy ? 'Revalidando…' : combined ? 'Combinar con mi carrito' : 'Llevar al carrito'}
        </button>}
      <button type="button" className="button-secondary" onClick={() => close()}>Cancelar</button>
      {cart.lines.length > 0 && <Link className="history-link" to={path}>Ver mi carrito</Link>}
    </div>
  </section>
}
