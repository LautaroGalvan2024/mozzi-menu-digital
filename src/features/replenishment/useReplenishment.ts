import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useStoreAccount } from '../account/StoreAccount'
import { AccountError } from '../account/client'
import { DEFAULT_ORDER_LIMITS } from '../cart/cartOrderLimits'
import { useCart } from '../cart/CartProvider'
import { buildListPlan, listItemKey, type ListItem, type ListPlan, type Selection } from './plan'
import { loadSnapshot, nextPromotionChange, type ListEdit, type ListSnapshot } from './queries'
import { checkPendingAttempt } from '../cart/reviewedCart'
import { commitReview, pricingTime, reviewChanged, type Review } from './review'

const emptyPlan: ListPlan = {
  limits: DEFAULT_ORDER_LIMITS, rows: [], lines: [], issues: [], blocked: true, addedUnits: 0, totalUnits: 0,
  lineCount: 0, subtotal: 0, cartSubtotal: 0, minimum: 0, currency: 'ARS', locale: 'es-AR',
}

function usePriceClock(data: ListSnapshot | undefined) {
  const [tick, setTick] = useState(0)
  const clock = useMemo(() => data
    ? new Date(Date.parse(data.source.serverNow) + Math.max(0, tick - data.receivedAt))
    : new Date(0), [data, tick])
  useEffect(() => {
    if (!data) return
    const next = nextPromotionChange(data.products, clock.getTime())
    if (!Number.isFinite(next)) return
    const wake = () => setTick(Date.now())
    const timer = window.setTimeout(wake, Math.min(2_000_000_000, Math.max(0, next - pricingTime(data).getTime())))
    const resume = () => { if (document.visibilityState === 'visible') wake() }
    document.addEventListener('visibilitychange', resume)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [clock, data])
  return clock
}

type Request = { action: 'reload' | 'preview' | 'apply' } | { action: 'save'; items: ListItem[] }
type Loaded = { owner: string; data: ListSnapshot }
const conflictMessage = 'Tu lista cambió en otro dispositivo. Actualizala antes de continuar.'
const cartChanged = 'Cambió tu carrito. Revisá los productos de nuevo.'

export function useReplenishment() {
  const account = useStoreAccount()
  const slug = account?.slug ?? ''
  const token = account?.listEnabled && account.enabled ? account.session?.sessionToken : undefined
  const owner = token ? JSON.stringify([slug, account?.session?.profile.id]) : ''
  const cart = useCart()
  const { activateRestaurant } = cart
  const inStore = cart.restaurantSlug === slug && cart.channel === 'store'
  const [loaded, setLoaded] = useState<Loaded>()
  const data = loaded?.owner === owner ? loaded.data : undefined
  const [selected, setSelected] = useState<Selection>({})
  const selection = data ? selected : {}
  const [review, setReview] = useState<Review | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [disabled, setDisabled] = useState(false)
  const [changed, setChanged] = useState(false)
  const pendingEdit = useRef<ListEdit | null>(null)
  const operation = useRef<symbol | null>(null)
  const latest = useRef(cart)
  useLayoutEffect(() => { latest.current = cart }, [cart])
  useLayoutEffect(() => () => { operation.current = null }, [owner, token, inStore])
  const serverNow = usePriceClock(data)
  const plan = useMemo(() => data ? buildListPlan(data, cart.lines, selected, serverNow) : emptyPlan,
    [cart.lines, data, selected, serverNow])
  const version = data?.source.version ?? 0

  useEffect(() => {
    if (!data || !review || busy) return
    const current = { plan, before: JSON.stringify(cart.lines), version }
    if (reviewChanged(review, current)) {
      setReview(null)
      setChanged(true)
      setNotice('Cambió tu carrito o la vigencia de una oferta. Revisá la selección antes de continuar.')
    }
  }, [busy, cart.lines, data, plan, review, version])

  function editFor(items: ListItem[]) {
    const pending = pendingEdit.current
    if (pending?.version === version && JSON.stringify(pending.items) === JSON.stringify(items)) return pending
    const edit = { version, requestId: crypto.randomUUID(), items }
    pendingEdit.current = edit
    return edit
  }

  function report(reason: unknown) {
    if (reason instanceof AccountError) {
      account?.onError(reason)
      if (reason.code === 'STORE_LIST_CONFLICT') setConflict(true)
      if (reason.code === 'STORE_LIST_DISABLED') {
        setDisabled(true)
        setLoaded(undefined)
        setSelected({})
      }
    }
    setError(reason instanceof Error ? reason.message : 'No pudimos actualizar tu lista.')
  }

  async function run(request: Request) {
    const { action } = request
    if (!slug || !token || !inStore || operation.current || disabled) return false
    if (action !== 'reload' && (!data || conflict)) return false
    if (action === 'apply' && !review) return false
    const id = Symbol()
    operation.current = id
    const active = () => operation.current === id
    setBusy(true)
    setError('')
    setNotice('')
    setChanged(false)
    try {
      if (action === 'apply' || action === 'preview') checkPendingAttempt(slug)
      const before = JSON.stringify(cart.lines)
      const edit = request.action === 'save' ? editFor(request.items) : undefined
      const fresh = await loadSnapshot({ slug, token }, cart.lines, edit, action === 'apply' && review ? review : undefined)
      if (!active()) return false
      if (action === 'save' || action === 'reload') {
        pendingEdit.current = null
        const keys = new Set(fresh.source.items.map(listItemKey))
        const kept = Object.entries(selection).filter(([key]) => keys.has(key))
        setSelected(Object.fromEntries(kept))
        if (action === 'reload' && data && version !== fresh.source.version) {
          const removed = Object.keys(selection).length - kept.length
          const detail = removed ? ' Algunos productos elegidos ya no están en tu lista.' : ''
          setNotice(`Tu lista cambió en otro equipo.${detail} Revisá la selección de esta semana.`)
        }
        setLoaded({ owner, data: fresh })
        setReview(null)
        setConflict(false)
        if (action === 'save') setNotice('Lista guardada.')
        return true
      }
      if (fresh.source.version !== version) {
        setReview(null)
        setConflict(true)
        setError(conflictMessage)
        return false
      }
      setLoaded({ owner, data: fresh })
      const next = buildListPlan(fresh, cart.lines, selection, pricingTime(fresh))
      if (before !== JSON.stringify(latest.current.lines) || (review && review.before !== before)) {
        setReview(null)
        setNotice(cartChanged)
        return false
      }
      if (next.blocked || !next.addedUnits) {
        setReview(null)
        setNotice(next.blocked ? 'Revisá la selección antes de continuar.' : 'Tu carrito ya tiene las cantidades elegidas.')
        return false
      }
      const candidate = { plan: next, before, version }
      if (action === 'preview' || !review || reviewChanged(review, candidate)) {
        setReview(candidate)
        if (action === 'apply') {
          setChanged(true)
          setNotice('Cambiaron los precios, los productos o la disponibilidad. Revisá el nuevo subtotal antes de confirmar.')
        }
        return action === 'preview'
      }
      if (fresh.source.reviewValid !== true) {
        setReview(null)
        setError('No pudimos verificar los productos y el subtotal. Revisá la selección de nuevo. Tu carrito sigue igual.')
        return false
      }
      const applied = await commitReview(slug, candidate, () => active() ? latest.current : null)
      if (!active()) return false
      setReview(null)
      if (!applied) setNotice(cartChanged)
      return applied
    } catch (reason) {
      if (active()) {
        setReview(null)
        report(reason)
      }
      return false
    } finally {
      if (active()) {
        operation.current = null
        setBusy(false)
      }
    }
  }

  const load = useEffectEvent(() => { void run({ action: 'reload' }) })
  useEffect(() => {
    if (slug && token && !inStore) activateRestaurant(slug, 'store')
  }, [activateRestaurant, inStore, slug, token])
  useEffect(() => {
    if (!slug || !token || !inStore) return
    // A hidden or immediately remounted view must not start a second read of
    // the entire assortment. Superseded requests are also ignored by run().
    let cancelled = false
    queueMicrotask(() => { if (!cancelled) load() })
    return () => { cancelled = true }
  }, [inStore, owner, slug, token])

  function changeSelection(next: (previous: Selection) => Selection) {
    if (operation.current) return
    setReview(null)
    setNotice('')
    setChanged(false)
    setSelected(next)
  }

  return {
    ready: !!data && inStore,
    loading: !data && !disabled && (!error || busy),
    disabled, busy, error, notice, conflict, changed, version, selection, serverNow, plan,
    review: data ? review?.plan ?? null : null,
    rows: plan.rows,
    categories: data?.meta.categories ?? [],
    save: (items: ListItem[]) => run({ action: 'save', items }),
    reload: () => run({ action: 'reload' }),
    preview: () => run({ action: 'preview' }),
    apply: () => run({ action: 'apply' }),
    cancelReview: () => { if (!operation.current && review) { setReview(null); setNotice(''); setChanged(false) } },
    setTarget(key: string, quantity: number | null) {
      changeSelection(previous => {
        const next = { ...previous }
        if (quantity === null) delete next[key]
        else next[key] = quantity
        return next
      })
    },
    selectAll(value: boolean) {
      changeSelection(() => value
        ? Object.fromEntries(plan.rows.filter(row => !row.issue).map(row => [row.key, row.target]))
        : {})
    },
  }
}
