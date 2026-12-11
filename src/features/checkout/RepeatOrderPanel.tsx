import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { commercePath } from '../../lib/commerce-channel'
import { formatMoney } from '../../lib/money'
import { supabase } from '../../lib/supabase/client'
import { useCart } from '../cart/CartProvider'
import { loadRepeatReview, type RepeatAccess } from './repeat-order'

type Review = Awaited<ReturnType<typeof loadRepeatReview>>

export default function RepeatOrderPanel({ slug, access }: { slug: string; access: RepeatAccess }) {
  const cart = useCart()
  const latestCart = useRef(cart)
  useEffect(() => { latestCart.current = cart }, [cart])
  const navigate = useNavigate()
  const enabled = useQuery({
    queryKey: ['store-repeat-enabled', slug],
    enabled: Boolean(slug),
    retry: false,
    staleTime: 60_000,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.rpc('get_store_repeat_enabled', { p_restaurant_slug: slug }).abortSignal(signal)
      return !error && data === true
    },
  })
  const [review, setReview] = useState<Review | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [reviewNotice, setReviewNotice] = useState('')
  const inFlight = useRef(false)
  const generation = useRef(0)
  useEffect(() => () => { generation.current++ }, [])

  if (!enabled.data) return null
  const inStore = cart.restaurantSlug === slug && cart.channel === 'store'
  const existingLines = inStore ? cart.lines : []
  const money = (amount: number) => formatMoney(amount, review?.currency, review?.locale)

  async function run(apply: boolean) {
    if (inFlight.current) return
    inFlight.current = true
    const request = generation.current
    setBusy(true)
    setError('')
    setReviewNotice('')
    if (!inStore && !apply) cart.activateRestaurant(slug, 'store')
    const before = inStore ? JSON.stringify(cart.lines) : ''
    try {
      const next = await loadRepeatReview(slug, access)
      if (request !== generation.current) return
      if (!apply || JSON.stringify(next) !== JSON.stringify(review)) {
        setReview(next)
        if (apply) setReviewNotice('Actualizamos la revisión porque cambiaron los precios, los productos o la disponibilidad.')
        return
      }
      const current = latestCart.current
      if (current.restaurantSlug !== slug || current.channel !== 'store' || JSON.stringify(current.lines) !== before) {
        setReviewNotice('El carrito cambió mientras lo revisabas. Revisá el contenido actual antes de continuar.')
        return
      }
      if (!next.rows.length) return
      if (!current.replaceReviewedLines(next.rows.map(({ line }) => ({ ...line, key: crypto.randomUUID() })))) {
        setReviewNotice('El carrito cambió en otra pestaña. Revisá el contenido actual antes de continuar.')
        return
      }
      void navigate(commercePath(slug, 'store', '/carrito'))
    } catch (failure) {
      if (request === generation.current) setError(failure instanceof Error ? failure.message : 'No pudimos consultar la recompra.')
    } finally {
      inFlight.current = false
      if (request === generation.current) setBusy(false)
    }
  }

  return <section className="form-card text-left" aria-label="Repetir pedido">
    {review ? <>
      <h2 className="font-semibold">Revisá los productos para tu carrito</h2>
      {reviewNotice ? <p role="status">{reviewNotice}</p> : null}
      {review.rows.length ? <ul className="mt-3 grid gap-2">
        {review.rows.map(({ line, total, previousTotal, previousQuantity }, index) =>
          <li key={index} className="border-b border-stone-200 pb-2">
            <strong>{line.quantity} × {line.productName}</strong> · {money(total)}
            {line.selectedOptions.length ? <p className="text-sm">{line.selectedOptions.map(option => option.name).join(' · ')}</p> : null}
            {previousQuantity !== line.quantity || previousTotal !== total
              ? <p className="text-sm">Antes: {previousQuantity} unidades por {money(previousTotal)}.</p> : null}
          </li>)}
      </ul> : <p>No hay productos disponibles para armar el carrito desde este pedido.</p>}
      {review.notices.length ? <ul className="mt-3 grid gap-1 text-sm">{review.notices.map((notice, index) =>
        <li key={index}><strong>{notice.name}</strong> · {notice.reason}</li>,
      )}</ul> : null}
      {review.rows.length ? <>
        <p className="mt-3 font-semibold">Subtotal actual {money(review.subtotal)}</p>
        {review.subtotal < review.minimum ? <p className="text-sm">El mínimo actual es {money(review.minimum)}. Podés agregar productos en el carrito.</p> : null}
      </> : null}
      {existingLines.length ? <p className="mt-3 text-sm">Tu carrito actual tiene {existingLines.length} {existingLines.length === 1 ? 'renglón' : 'renglones'}. Esta acción lo reemplaza.</p> : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <button className="button-primary" type="button" disabled={busy || !inStore || !review.rows.length} onClick={() => void run(true)}>
          {busy ? 'Revalidando…' : existingLines.length ? 'Reemplazar carrito' : 'Llevar al carrito'}
        </button>
        <button className="button-secondary" type="button" disabled={busy} onClick={() => { setReview(null); setError(''); setReviewNotice('') }}>
          Cancelar
        </button>
      </div>
    </> : <button className="button-secondary" type="button" disabled={busy} onClick={() => void run(false)}>
      {busy ? 'Consultando productos…' : 'Repetir pedido'}
    </button>}
    {error ? <p className="form-error mt-2" role="alert">{error}</p> : null}
  </section>
}
