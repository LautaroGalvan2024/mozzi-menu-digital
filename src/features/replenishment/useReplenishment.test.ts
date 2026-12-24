import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { recordCheckoutAttempt } from '../../lib/checkout-attempt'
import { commerceStorageKey } from '../../lib/commerce-channel'
import { AccountError } from '../account/client'
import { CartProvider } from '../cart/CartProvider'
import { listItemKey } from './items'
import { useReplenishment } from './useReplenishment'
import { cartLine, id, item, product, slug, snapshot } from './test-fixtures'

const mocks = vi.hoisted(() => ({ account: vi.fn(), read: vi.fn(), onError: vi.fn() }))
vi.mock('../account/StoreAccount', () => ({ useStoreAccount: mocks.account }))
vi.mock('./queries', async importOriginal => ({
  ...await importOriginal<typeof import('./queries')>(), loadSnapshot: mocks.read,
}))

const session = (customer = id(800), token = 'first') => ({
  slug, enabled: true, listEnabled: true, onError: mocks.onError,
  session: { sessionToken: token, profile: { id: customer } },
})
const basket = commerceStorageKey('cart', slug, 'store')

async function ready() {
  const hook = renderHook(useReplenishment, { wrapper: CartProvider })
  await waitFor(() => expect(hook.result.current.ready).toBe(true))
  return hook
}

async function preview() {
  const hook = await ready()
  act(() => hook.result.current.selectAll(true))
  await act(async () => { expect(await hook.result.current.preview()).toBe(true) })
  return hook
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.account.mockReturnValue(session())
  mocks.read.mockResolvedValue(snapshot())
  localStorage.clear()
  sessionStorage.clear()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  localStorage.clear()
  sessionStorage.clear()
})

describe('reviewed replenishment with the store cart provider', () => {
  it('keeps the first read single under React strict effects', async () => {
    const { result } = renderHook(useReplenishment, { wrapper: CartProvider, reactStrictMode: true })
    await waitFor(() => expect(result.current.ready).toBe(true))
    expect(mocks.read).toHaveBeenCalledOnce()
  })

  it('withdraws a preview when a promotion expires while the list is open', async () => {
    const { result } = await ready()
    vi.useFakeTimers()
    const sku = product(1, { promotionalPriceCents: 800, promotionEndsAt: '2026-12-24T17:30:02Z' })
    mocks.read.mockResolvedValue(snapshot(undefined, [sku]))
    act(() => result.current.selectAll(true))
    await act(async () => { expect(await result.current.preview()).toBe(true) })
    expect(result.current.review?.subtotal).toBe(4800)
    act(() => { vi.advanceTimersByTime(2000) })
    expect(result.current.review).toBeNull()
    expect(result.current.plan.subtotal).toBe(6000)
    expect(result.current.notice).toContain('vigencia')
    expect(localStorage.getItem(basket)).toBeNull()
  })

  it('requires a review and a second confirmation after price changes, performs a single write on double tap', async () => {
    const menu = commerceStorageKey('cart', slug, 'menu')
    const other = commerceStorageKey('cart', 'tienda-b', 'store')
    localStorage.setItem(basket, JSON.stringify([cartLine(1, 4)]))
    localStorage.setItem(menu, 'unchanged')
    localStorage.setItem(other, 'unchanged')
    const { result } = await preview()
    expect(result.current.review).toMatchObject({ addedUnits: 2, subtotal: 6000 })
    const fresh = snapshot(undefined, [product(1, { basePriceCents: 1100 })])
    mocks.read.mockResolvedValue(fresh)
    await act(async () => { expect(await result.current.apply()).toBe(false) })
    expect(result.current.changed).toBe(true)
    expect(result.current.review?.subtotal).toBe(6600)
    expect(JSON.parse(localStorage.getItem(basket)!)[0].quantity).toBe(4)
    await act(async () => {
      expect(await Promise.all([result.current.apply(), result.current.apply()])).toEqual([true, false])
    })
    expect(JSON.parse(localStorage.getItem(basket)!)).toEqual([
      expect.objectContaining({ key: cartLine(1).key, quantity: 6, unitPriceCents: 1100 }),
    ])
    expect(localStorage.getItem(menu)).toBe('unchanged')
    expect(localStorage.getItem(other)).toBe('unchanged')
    expect(result.current.plan.addedUnits).toBe(0)
    expect(mocks.read).toHaveBeenCalledTimes(4)
  })

  it('accepts a new catalog revision if the reviewed basket is unchanged and server-validated', async () => {
    const { result } = await preview()
    const fresh = snapshot()
    fresh.source.catalogRevision++
    fresh.meta = { ...fresh.meta, revision: fresh.source.catalogRevision }
    mocks.read.mockResolvedValue(fresh)
    await act(async () => { expect(await result.current.apply()).toBe(true) })
    expect(result.current.changed).toBe(false)
    expect(JSON.parse(localStorage.getItem(basket)!)).toMatchObject([{ productId: id(1), quantity: 6 }])
  })

  it('requires confirmation for offsetting price changes even when the subtotal is still valid', async () => {
    const items = [item(1), item(2)]
    mocks.read.mockResolvedValue(snapshot(items, [product(1), product(2)]))
    const { result } = await preview()
    const fresh = snapshot(items, [product(1, { basePriceCents: 900 }), product(2, { basePriceCents: 1100 })])
    fresh.source.catalogRevision++
    fresh.meta = { ...fresh.meta, revision: fresh.source.catalogRevision }
    mocks.read.mockResolvedValue(fresh)
    await act(async () => { expect(await result.current.apply()).toBe(false) })
    expect(result.current.changed).toBe(true)
    expect(result.current.review?.subtotal).toBe(2000)
    expect(localStorage.getItem(basket)).toBeNull()
  })

  it('does not overwrite a cart edited by a second tab while reviewing', async () => {
    const { result } = await preview()
    const changed = JSON.stringify([cartLine(3, 7)])
    localStorage.setItem(basket, changed)
    await act(async () => { expect(await result.current.apply()).toBe(false) })
    expect(result.current.notice).toMatch(/Cambió tu carrito/)
    expect(localStorage.getItem(basket)).toBe(changed)
  })

  it.each([false, undefined])('requires positive server validation before applying when reviewValid is %s', async reviewValid => {
    const { result } = await preview()
    const snapshotAfterReview = snapshot()
    snapshotAfterReview.source.reviewValid = reviewValid
    mocks.read.mockResolvedValue(snapshotAfterReview)
    await act(async () => { expect(await result.current.apply()).toBe(false) })
    expect(result.current.review).toBeNull()
    expect(result.current.error).toContain('Tu carrito sigue igual')
    expect(localStorage.getItem(basket)).toBeNull()
  })

  it('checks uncertain attempts opened while confirmation is in flight, preserving the recovery key', async () => {
    const { result } = await preview()
    mocks.read.mockImplementationOnce(async () => {
      recordCheckoutAttempt(slug, id(99), 'a'.repeat(64), 'uncertain', 6000, 'store', 'whatsapp')
      return snapshot()
    })
    await act(async () => { expect(await result.current.apply()).toBe(false) })
    expect(result.current.error).toContain('pendiente de confirmar')
    expect(localStorage.getItem(basket)).toBeNull()
    expect(sessionStorage.getItem(commerceStorageKey('checkout-attempt', slug, 'store'))).toContain(id(99))
  })

  it('blocks a new stock restriction without silently reducing the desired amount', async () => {
    const { result } = await preview()
    mocks.read.mockResolvedValue(snapshot(undefined, undefined, [{ productId: id(1), quantity: 3 }]))
    await act(async () => { expect(await result.current.apply()).toBe(false) })
    expect(result.current.review).toBeNull()
    expect(result.current.plan).toMatchObject({ addedUnits: 6, blocked: true })
    expect(result.current.plan.issues[0]).toContain('hasta 3')
    expect(localStorage.getItem(basket)).toBeNull()
  })

  it('keeps eligible targets after a conflict, drops removed choices and never forces a write', async () => {
    mocks.read.mockResolvedValue(snapshot([item(1, 6), item(2, 3)], [product(1), product(2)]))
    const { result } = await preview()
    const newer = snapshot([item(1, 8)])
    newer.source.version++
    mocks.read.mockResolvedValue(newer)
    await act(async () => { expect(await result.current.apply()).toBe(false) })
    expect(result.current.conflict).toBe(true)
    await act(async () => { expect(await result.current.save([item(1)])).toBe(false) })
    await act(async () => { expect(await result.current.reload()).toBe(true) })
    expect(result.current.rows[0]?.item.quantity).toBe(8)
    expect(result.current.conflict).toBe(false)
    expect(result.current.selection).toEqual({ [listItemKey(item(1))]: 6 })
    expect(result.current.review).toBeNull()
    expect(result.current.notice).toContain('ya no están en tu lista')
    expect(localStorage.getItem(basket)).toBeNull()
  })

  it('reuses the save request ID only for retries of the same edit', async () => {
    const { result } = await ready()
    mocks.read.mockRejectedValue(new AccountError('NETWORK'))
    for (const quantity of [3, 3, 5]) {
      await act(async () => { expect(await result.current.save([item(1, quantity)])).toBe(false) })
    }
    const edits = mocks.read.mock.calls.slice(1).map(call => call[2])
    expect(edits[0].version).toBe(2)
    expect(edits[0].requestId).toMatch(/^[0-9a-f-]{36}$/)
    expect(edits[0].requestId).toBe(edits[1].requestId)
    expect(edits[0].requestId).not.toBe(edits[2].requestId)
  })

  it('preserves the weekly selection on reauthentication by its owner and hides it from another customer', async () => {
    const { result, rerender } = await ready()
    act(() => result.current.setTarget(listItemKey(item(1)), 4))
    mocks.account.mockReturnValue({ ...session(), session: null })
    rerender()
    expect(result.current.rows).toEqual([])
    expect(result.current.selection).toEqual({})
    mocks.account.mockReturnValue(session(id(800), 'new'))
    rerender()
    await waitFor(() => expect(result.current.busy).toBe(false))
    expect(result.current.plan.addedUnits).toBe(4)
    mocks.account.mockReturnValue(session(id(801), 'someone-else'))
    mocks.read.mockResolvedValue(snapshot([], []))
    rerender()
    expect(result.current.selection).toEqual({})
    await waitFor(() => expect(result.current.ready).toBe(true))
    expect(result.current.rows).toEqual([])
    expect(result.current.review).toBeNull()
  })

  it('propagates disabled flags and rejects late answers after unmount', async () => {
    const { result } = await ready()
    const disabled = new AccountError('STORE_LIST_DISABLED')
    mocks.read.mockRejectedValueOnce(disabled)
    await act(async () => { expect(await result.current.reload()).toBe(false) })
    expect(result.current.disabled).toBe(true)
    expect(mocks.onError).toHaveBeenCalledWith(disabled)
    expect(result.current.rows).toEqual([])
    const second = await preview()
    let resolve!: (value: ReturnType<typeof snapshot>) => void
    mocks.read.mockReturnValueOnce(new Promise(done => { resolve = done }))
    let request!: Promise<boolean>
    act(() => { request = second.result.current.apply() })
    second.unmount()
    resolve(snapshot())
    expect(await request).toBe(false)
    expect(localStorage.getItem(basket)).toBeNull()
  })
})
