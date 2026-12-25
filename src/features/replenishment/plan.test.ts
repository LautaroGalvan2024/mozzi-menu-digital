import { describe, expect, it } from 'vitest'
import { buildListPlan, combineItems, fromCartLine, listItemKey, reviewedLines } from './plan'
import { cartLine, id, item, product, serverNow, snapshot } from './test-fixtures'

const target = (quantity: number) => ({ [listItemKey(item(1))]: quantity })
const stock = (quantity: number) => [{ productId: id(1), quantity }]

describe('weekly replenishment', () => {
  it.each([[0, 6], [2, 4], [4, 2], [6, 0], [8, 0]])('completes %i units to a target of six by adding %i', (existing, added) => {
    const source = snapshot([item(1, 2)], [product(1)], stock(10))
    const basket = existing ? [cartLine(1, existing)] : []
    const plan = buildListPlan(source, basket, target(6))
    expect(plan).toMatchObject({ addedUnits: added, blocked: false, totalUnits: Math.max(6, existing), lineCount: 1 })
    expect(plan.rows[0]).toMatchObject({ target: 6, inCart: existing, priceChanged: false })
    expect(source.source.items[0]?.quantity).toBe(2)
    expect(basket[0]?.quantity ?? 0).toBe(existing)
    if (added) {
      const next = reviewedLines(plan)
      expect(next[0]?.key).toMatch(existing ? new RegExp(cartLine(1).key) : /^[0-9a-f-]{36}$/)
      expect(buildListPlan(source, next, target(6)).addedUnits).toBe(0)
    } else expect(reviewedLines(plan)).toEqual([])
  })

  it('counts noted units toward the target without pooling their tier prices', () => {
    const sku = product(1, { quantityThreshold: { minimumQuantity: 6, unitPriceCents: 700 } })
    const list = snapshot([{ ...item(1, 6), lineTotalCents: 4200 }], [sku], stock(6))
    const noted = { ...cartLine(1, 4), notes: 'Entregar separado' }
    const plan = buildListPlan(list, [noted], target(6))
    expect(plan).toMatchObject({ addedUnits: 2, totalUnits: 6, lineCount: 2, subtotal: 6000, cartSubtotal: 4000, blocked: false })
    expect(plan.rows[0]).toMatchObject({
      inCart: 4, hasNotes: true, addsLine: true, added: 2, total: 6000, delta: 2000, offer: null, priceChanged: false,
    })
    const applied = reviewedLines(plan)
    expect(applied[0]).toMatchObject(noted)
    expect(applied[1]).toMatchObject({ notes: '', quantity: 2, key: expect.stringMatching(/^[0-9a-f-]{36}$/) })
    expect(buildListPlan(list, applied, target(6)).addedUnits).toBe(0)
  })

  it('extends only the plain line and reprices its existing units when that line reaches a tier', () => {
    const sku = product(1, { quantityThreshold: { minimumQuantity: 6, unitPriceCents: 700 } })
    const basket = [
      { ...cartLine(1, 1), key: id(80), notes: 'Frío' }, cartLine(1, 4),
      { ...cartLine(1, 1), key: id(81), notes: 'Al natural' },
    ]
    const plan = buildListPlan(snapshot([item(1, 8)], [sku]), basket, target(8))
    expect(plan).toMatchObject({ addedUnits: 2, lineCount: 3, subtotal: 6200, cartSubtotal: 6000 })
    expect(plan.rows[0]).toMatchObject({ inCart: 6, addsLine: false, total: 6200, delta: 200 })
    expect(reviewedLines(plan)).toMatchObject([basket[0], { ...basket[1], quantity: 6 }, basket[2]])
  })

  it('retains eight annotated units for a target of six, without a zero-quantity new line', () => {
    const basket = [{ ...cartLine(1, 8), notes: 'Frío' }]
    const plan = buildListPlan(snapshot(), basket, target(6))
    expect(plan).toMatchObject({ addedUnits: 0, lineCount: 1, subtotal: 8000 })
    expect(plan.rows[0]).toMatchObject({ inCart: 8, addsLine: false, delta: 0, total: 8000 })
    expect(plan.lines).toMatchObject(basket)
    expect(reviewedLines(plan)).toEqual([])
  })

  it('allows an unannotated 26th line in the default store capacity', () => {
    const basket = Array.from({ length: 25 }, (_, n) => ({ ...cartLine(1), notes: String(n), key: id(600 + n) }))
    const plan = buildListPlan(snapshot(), basket, target(26))
    expect(plan).toMatchObject({ addedUnits: 1, totalUnits: 26, lineCount: 26, blocked: false })
    expect(plan.rows[0]?.addsLine).toBe(true)
    expect(reviewedLines(plan)).toHaveLength(26)
  })

  it('keeps variants and notes separate and shares inventory across options of one SKU', () => {
    const envase = id(50)
    const family = { id: id(51), name: 'Jugo', description: '', imagePath: null, axes: ['Sabor'] }
    const juice = product(1, {
      family, variantAttributes: { Sabor: 'Manzana' },
      optionGroups: [{ id: id(52), name: 'Envase', required: false, minSelect: 0, maxSelect: 1, sortOrder: 1,
        options: [{ id: envase, name: 'Vidrio', sortOrder: 1, priceDeltaCents: 100 }] }],
    })
    const water = product(2, { family, variantAttributes: { Sabor: 'Pera' } })
    const glass = item(1, 5, [envase])
    const list = snapshot([item(1, 6), glass], [juice, water], stock(10))
    const lines = [cartLine(1, 2), { ...cartLine(1, 2), key: id(300), notes: 'En otra bolsa' }, cartLine(2, 10)]
    const tooMany = buildListPlan(list, lines, { ...target(6), [listItemKey(glass)]: 5 })
    expect(tooMany.blocked).toBe(true)
    expect(tooMany.issues.join(' ')).toContain('11 unidades')
    expect(reviewedLines(tooMany)).toEqual([])
    const plan = buildListPlan(list, lines, { ...target(6), [listItemKey(glass)]: 4 })
    expect(plan).toMatchObject({ blocked: false, lineCount: 4, totalUnits: 20, subtotal: 20400 })
    expect(plan.rows[0]).toMatchObject({ inCart: 4, added: 2, total: 6000 })
    expect(plan.rows[1]).toMatchObject({ optionNames: ['Vidrio'], total: 4400, priceChanged: false })
    expect(plan.lines[1]).toMatchObject({ key: id(300), quantity: 2, notes: 'En otra bolsa' })
    expect(plan.lines[2]?.productName).toContain('Pera')
    expect(plan.rows[0]?.name).toContain('Manzana')
  })

  it('distinguishes untracked, sold out, paused, unpublished and changed options without losing rows', () => {
    const rows = [item(1), item(2), item(3), item(4), item(5, 1, [id(90)])]
    const list = snapshot(rows, [product(1), product(2, { available: false }), product(3, { available: false }), product(5)],
      [{ productId: id(2), quantity: 0 }])
    const plan = buildListPlan(list, [], target(7))
    expect(plan.rows.map(row => row.issue)).toEqual([null, 'Sin stock por ahora.', 'No disponible por ahora.',
      'Ya no está publicado.', 'Cambiaron las opciones. Revisá el producto.'])
    expect(plan.rows[0]).toMatchObject({ cap: null, category: { name: 'Almacén' }, target: 7 })
    expect(plan.rows[3]).toMatchObject({ product: undefined, name: 'Producto 4', total: null })
    expect(plan.blocked).toBe(false)
    for (const invalid of rows.slice(1)) {
      const mixed = buildListPlan(list, [], { ...target(7), [listItemKey(invalid)]: 1 })
      expect(mixed.blocked).toBe(true)
      expect(reviewedLines(mixed)).toEqual([])
    }
  })

  it('reports capacity, not a stock shortage, when inventory is masked by the store limit', () => {
    const list = snapshot([item(1, 300)], [product(1)], stock(100))
    const plan = buildListPlan(list, [], target(300))
    expect(plan.rows[0]?.cap).toBeNull()
    expect(plan.issues).toEqual(['Son 300 unidades. Elegí hasta 100 por pedido.'])
    expect(reviewedLines(plan)).toEqual([])
  })

  it('blocks unavailable cart items, missing selections and paused stores', () => {
    const list = snapshot()
    expect(buildListPlan(list, [cartLine(42)], target(6)).blocked).toBe(true)
    expect(buildListPlan(list, [], { ...target(6), stale: 1 }).blocked).toBe(true)
    const paused = { ...list, meta: { ...list.meta, restaurant: { ...list.meta.restaurant, acceptsOrders: false } } }
    expect(buildListPlan(paused, [], target(6)).blocked).toBe(true)
  })

  it('reprices the complete line, including existing units when crossing a threshold', () => {
    const qty = product(1, { quantityThreshold: { minimumQuantity: 6, unitPriceCents: 700 } })
    const plan = buildListPlan(snapshot([item(1, 6)], [qty]), [cartLine(1, 4)], target(6))
    expect(plan).toMatchObject({ subtotal: 4200, cartSubtotal: 4000 })
    expect(plan.rows[0]).toMatchObject({ added: 2, delta: 200, total: 4200, priceChanged: true })
    expect(plan.rows[0]?.offer).toMatch(/Desde 6 unidades/)
  })

  it('uses the server window [start,end) and the best applicable bundle', () => {
    const sku = product(1, { promotionalPriceCents: 600, promotionStartsAt: serverNow, promotionEndsAt: '2026-12-24T18:00:00Z',
      quantityPrices: [{ quantity: 2, totalPriceCents: 1400 }, { quantity: 3, totalPriceCents: 2500 }] })
    const list = snapshot([item(1, 6)], [sku])
    const during = buildListPlan(list, [], target(6))
    expect(during.subtotal).toBe(3600)
    expect(during.rows[0]?.offer).toContain('40% menos')
    for (const date of ['2026-12-24T17:29:59Z', '2026-12-24T18:00:00Z']) {
      const outside = buildListPlan(list, [], target(6), new Date(date))
      expect(outside.subtotal).toBe(4200)
      expect(outside.rows[0]?.offer).toMatch(/^2 por/)
    }
  })

  it('permits a large assortment, checks only the final merged order and never clips it', () => {
    const assortment = Array.from({ length: 80 }, (_, i) => item(i + 1, 4))
    const list = snapshot(assortment, assortment.map((_, i) => product(i + 1)))
    const basket = [cartLine(1, 2)]
    const choose = (n: number) => Object.fromEntries(assortment.slice(0, n).map(row => [listItemKey(row), 4]))
    const ok = buildListPlan(list, basket, choose(25))
    expect(ok.rows).toHaveLength(80)
    expect(ok).toMatchObject({ blocked: false, totalUnits: 100, addedUnits: 98, lineCount: 25 })
    const extraLine = buildListPlan(list, [], Object.fromEntries(Object.keys(choose(26)).map(key => [key, 1])))
    expect(extraLine).toMatchObject({ blocked: false, totalUnits: 26, lineCount: 26 })
    const excessUnit = buildListPlan(list, basket, { ...choose(25), ...target(5) })
    expect(excessUnit).toMatchObject({ blocked: true, totalUnits: 101, lineCount: 25 })
    for (const invalid of [excessUnit, buildListPlan(list, [], choose(80))]) expect(reviewedLines(invalid)).toEqual([])
    expect(basket).toEqual([cartLine(1, 2)])
  })

  it('adds one reference to 899 existing ones, preserving all keys on a repeat and rejecting a 901st unit', () => {
    const basket = Array.from({ length: 899 }, (_, i) => cartLine(i + 2))
    const list = snapshot([item(1)], Array.from({ length: 900 }, (_, i) => product(i + 1)))
    list.source.maxOrderUnits = 900
    const plan = buildListPlan(list, basket, target(1))
    expect(plan).toMatchObject({ totalUnits: 900, lineCount: 900, addedUnits: 1, blocked: false, subtotal: 900000 })
    const applied = reviewedLines(plan)
    expect(applied).toHaveLength(900)
    expect(applied.slice(0, 899).map(line => line.key)).toEqual(basket.map(line => line.key))
    expect(buildListPlan(list, applied, target(1)).addedUnits).toBe(0)
    const tooMany = buildListPlan(list, applied, target(2))
    expect(tooMany).toMatchObject({ totalUnits: 901, lineCount: 900, blocked: true })
    expect(reviewedLines(tooMany)).toEqual([])
  })

  it('combines 100 saved products with the 200 in the cart, rejects unit 301 without a partial apply', () => {
    const basket = Array.from({ length: 200 }, (_, i) => cartLine(101 + i))
    const saved = Array.from({ length: 100 }, (_, i) => item(i + 1))
    const list = snapshot(saved, Array.from({ length: 300 }, (_, i) => product(i + 1)))
    list.source.maxOrderUnits = 300
    const selection = Object.fromEntries(saved.map(row => [listItemKey(row), 1]))
    const plan = buildListPlan(list, basket, selection)
    expect(plan).toMatchObject({ totalUnits: 300, lineCount: 300, addedUnits: 100, blocked: false, issues: [] })
    const lines = reviewedLines(plan)
    expect(lines).toHaveLength(300)
    expect(buildListPlan(list, lines, selection).addedUnits).toBe(0)
    const extra = buildListPlan(list, basket, { ...selection, ...target(2) })
    expect(extra).toMatchObject({ totalUnits: 301, lineCount: 300, blocked: true, issues: ['Son 301 unidades. Elegí hasta 300 por pedido.'] })
    expect(reviewedLines(extra)).toEqual([])
    expect(basket).toHaveLength(200)
  })

  it('keeps 300 saved units editable after a limit reduction and requires a smaller weekly target', () => {
    const list = snapshot([item(1, 300)])
    list.source.maxOrderUnits = 65
    const plan = buildListPlan(list, [], target(300))
    expect(plan.rows[0]).toMatchObject({ issue: null, target: 300 })
    expect(plan.blocked).toBe(true)
    expect(buildListPlan(list, [cartLine(1, 45)], target(65))).toMatchObject({ blocked: false, addedUnits: 20 })
    expect(list.source.items[0]?.quantity).toBe(300)
  })

  it('keeps an excessive quote editable without displaying an unsafe amount or applying partial changes', () => {
    const options = Array.from({ length: 10 }, (_, i) => ({
      id: id(100 + i), name: 'Extra ' + i, sortOrder: i, priceDeltaCents: 1_000_000_000_000,
    }))
    const productWithExtras = product(1, {
      basePriceCents: 1_000_000_000_000,
      optionGroups: [{ id: id(50), name: 'Extras', sortOrder: 1, required: false, minSelect: 0, maxSelect: 10, options }],
    })
    const saved = item(1, 1, options.map(option => option.id))
    const list = snapshot([saved], [productWithExtras])
    list.source.maxOrderUnits = 900
    const key = listItemKey(saved)
    const high = buildListPlan(list, [], { [key]: 900 })
    expect(high.blocked).toBe(true)
    expect(high.issues.join()).toContain('importe supera')
    expect(high.rows[0]).toMatchObject({ target: 900, issue: null, total: null })
    expect(reviewedLines(high)).toEqual([])
    expect(buildListPlan(list, [], { [key]: 1 })).toMatchObject({ blocked: false, subtotal: 11_000_000_000_000 })
  })

  it('deduplicates imported configurations independently of option order and discards personal notes', () => {
    const first = item(1, 6, [id(5), id(6)])
    const again = item(1, 2, [id(6), id(5)])
    expect(combineItems([first], [again, item(2), item(2)])).toEqual([first, item(2)])
    expect(fromCartLine({ ...cartLine(2), notes: 'Personal' })).toEqual({ productId: id(2), optionIds: [], quantity: 1 })
  })
})
