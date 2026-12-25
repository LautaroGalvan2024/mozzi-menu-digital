import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CatalogRevisionChanged } from '../public-menu/api'
import { loadSnapshot } from './queries'
import { buildListPlan, listItemKey } from './plan'
import { cartLine, id, item, product, slug, snapshot } from './test-fixtures'

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), meta: vi.fn(), products: vi.fn() }))
vi.mock('../../lib/supabase/client', () => ({ supabase: { functions: { invoke: mocks.invoke } } }))
vi.mock('../public-menu/api', () => ({
  CatalogRevisionChanged: class extends Error {},
  fetchPublicCatalogMeta: mocks.meta,
  fetchPublicProductsByIds: mocks.products,
}))

const account = { slug, token: 'test-only' }
const edit = { version: 1, requestId: id(888), items: [item(1, 6)] }

afterEach(() => { vi.useRealTimers() })
beforeEach(() => {
  vi.resetAllMocks()
  mocks.invoke.mockResolvedValue({ data: snapshot().source })
  mocks.meta.mockResolvedValue(snapshot().meta)
  mocks.products.mockResolvedValue({ revision: 4, products: [product(1)] })
})

describe('store-scoped list snapshots', () => {
  it.each(['promotionStartsAt', 'promotionEndsAt'])('refreshes a quote crossing %s during the private RPC, even with the same revision', async boundary => {
    vi.useFakeTimers()
    const original = snapshot()
    const later = snapshot()
    later.source.serverNow = '2026-12-24T17:30:03Z'
    mocks.invoke.mockImplementationOnce(async () => {
      vi.advanceTimersByTime(3000)
      return { data: original.source }
    }).mockResolvedValueOnce({ data: later.source })
    const sku = product(1, { promotionalPriceCents: 800, [boundary]: '2026-12-24T17:30:02Z' })
    mocks.products.mockResolvedValue({ revision: 4, products: [sku] })
    const actual = await loadSnapshot(account, [], edit)
    expect(actual.source.serverNow).toBe(later.source.serverNow)
    expect(mocks.invoke.mock.calls.map(call => call[1].body.action)).toEqual(['saveList', 'getList'])
  })

  it.each([80, 100])('hydrates %i configurations and 25 other cart products through the batched catalog API', async count => {
    const rows = Array.from({ length: count }, (_, n) => item(n + 1, 100))
    const cart = Array.from({ length: 25 }, (_, n) => cartLine(101 + n))
    const caps = [...rows, ...cart].map(({ productId }) => ({ productId, quantity: 100 }))
    mocks.invoke.mockResolvedValue({ data: snapshot(rows, [], caps).source })
    mocks.products.mockImplementation(async (_slug, ids: string[]) => ({
      revision: 4, products: ids.map((uuid, n) => product(n, { id: uuid })),
    }))
    const result = await loadSnapshot(account, cart)
    expect(result.source.items).toHaveLength(count)
    expect(result.products).toHaveLength(count + cart.length)
    expect(mocks.invoke).toHaveBeenCalledWith('store-account', { timeout: 15_000, body: {
      slug, action: 'getList', sessionToken: account.token, cartProductIds: cart.map(line => line.productId),
    } })
    expect(mocks.products).toHaveBeenCalledExactlyOnceWith(slug, [...rows, ...cart].map(row => row.productId), 'store')
  })

  it('supports a 900-unit target and 900 additional basket products in a single saved-list transaction', async () => {
    const rows = Array.from({ length: 100 }, (_, n) => item(n + 1, 900))
    const cart = Array.from({ length: 900 }, (_, n) => cartLine(101 + n))
    const caps = [...rows, ...cart].map(({ productId }) => ({ productId, quantity: 900 }))
    const data = { ...snapshot(rows, [], caps).source, maxOrderUnits: 900 }
    mocks.invoke.mockResolvedValue({ data })
    mocks.products.mockImplementation(async (_slug, ids: string[]) => ({
      revision: 4, products: ids.map((uuid, n) => product(n, { id: uuid })),
    }))
    const result = await loadSnapshot(account, cart, { ...edit, items: rows })
    expect(result.source.maxOrderUnits).toBe(900)
    expect(result.products).toHaveLength(1000)
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
    expect(mocks.invoke.mock.calls[0]?.[1].body.cartProductIds).toHaveLength(900)
    expect(mocks.products).toHaveBeenCalledExactlyOnceWith(slug, [...rows, ...cart].map(row => row.productId), 'store')
  })

  it('retries a mixed batch revision without replaying a save and propagates unrelated failures', async () => {
    mocks.products.mockRejectedValueOnce(new CatalogRevisionChanged())
    expect((await loadSnapshot(account, [], edit)).products).toHaveLength(1)
    expect(mocks.invoke.mock.calls.map(call => call[1].body.action)).toEqual(['saveList', 'getList'])
    mocks.products.mockRejectedValueOnce(new Error('offline'))
    await expect(loadSnapshot(account, [])).rejects.toThrow('offline')
    expect(mocks.invoke).toHaveBeenCalledTimes(3)
  })

  it('requests a check of the projected totals, keeping distinct cart notes private', async () => {
    const data = snapshot()
    const lines = [cartLine(1, 2), { ...cartLine(1, 1), key: id(100), notes: 'Solo para el comercio' }]
    const plan = buildListPlan(data, lines, { [listItemKey(item(1))]: 6 })
    const review = { plan, before: JSON.stringify(lines), version: 2 }
    await loadSnapshot(account, lines, undefined, review)
    const payload = mocks.invoke.mock.calls[0]?.[1].body
    expect(payload.action).toBe('getList')
    expect(payload.review).toEqual({
      version: 2, subtotalCents: 6000, lines: [
        { productId: id(1), quantity: 5, optionIds: [], fromList: true },
        { productId: id(1), quantity: 1, optionIds: [], fromList: false },
      ],
    })
    expect(JSON.stringify(payload)).not.toContain('Solo para el comercio')
  })

  it('sends only merchandise, strips snapshots and retries an inconsistent read without replaying the write', async () => {
    mocks.products.mockResolvedValueOnce({ revision: 5, products: [] })
    const result = await loadSnapshot(account, [cartLine(1)], edit)
    expect(result.products).toHaveLength(1)
    expect(mocks.invoke.mock.calls.map(call => call[1].body.action)).toEqual(['saveList', 'getList'])
    expect(mocks.invoke.mock.calls[0]?.[1].body).toEqual({
      slug, action: 'saveList', sessionToken: account.token, version: edit.version, requestId: edit.requestId,
      items: [{ productId: id(1), quantity: 6, optionIds: [] }], cartProductIds: [id(1)],
    })
    expect(mocks.products).toHaveBeenCalledWith(slug, [id(1)], 'store')
  })

  it('rejects crossed tenant metadata and catalog churn rather than showing stale prices or partial results', async () => {
    const { meta } = snapshot()
    mocks.meta.mockResolvedValueOnce({ ...meta, restaurant: { ...meta.restaurant, slug: 'tienda-b' } })
    await expect(loadSnapshot(account, [])).rejects.toThrow('tienda')
    mocks.products.mockResolvedValue({ revision: 9, products: [] })
    await expect(loadSnapshot(account, [])).rejects.toThrow('catálogo cambió')
    expect(mocks.invoke).toHaveBeenCalledTimes(3)
  })

  it('rejects invalid list edits before the network and accepts a deliberate clear', async () => {
    for (const items of [[item(1, 0)], [item(1, 901)], [item(1, 1, [id(9), id(9)])],
      [item(1, 6, [id(5), id(6)]), item(1, 3, [id(6), id(5)])],
      Array.from({ length: 101 }, (_, n) => item(n + 1))]) {
      await expect(loadSnapshot(account, [], { ...edit, items })).rejects.toThrow('Revisá')
    }
    expect(mocks.invoke).not.toHaveBeenCalled()
    mocks.invoke.mockResolvedValue({ data: snapshot([], []).source })
    expect((await loadSnapshot(account, [], { ...edit, items: [] })).source.items).toEqual([])
    expect(mocks.products).not.toHaveBeenCalled()
  })

  it('rejects malformed stock and duplicate responses without marking the list as empty', async () => {
    for (const data of [
      snapshot([item(1), item(1)]).source,
      snapshot(undefined, undefined, [{ productId: id(1), quantity: -1 }]).source,
      { ...snapshot().source, catalogRevision: null },
      { ...snapshot().source, maxOrderUnits: 0 },
    ]) {
      mocks.invoke.mockResolvedValueOnce({ data })
      await expect(loadSnapshot(account, [])).rejects.toMatchObject({ code: 'INVALID_RESPONSE' })
    }
    expect(mocks.meta).not.toHaveBeenCalled()
  })
})
