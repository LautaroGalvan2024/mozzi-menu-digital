import { describe, expect, it } from 'vitest'
import type { PublicProduct } from '../../types/domain'
import { buildRepeatReview, sourceSchema, type RepeatSource } from './repeat-order'

const id = (n: number) => `9b000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const product = (n: number): PublicProduct => ({
  id: id(n), categoryId: id(90), code: String(n), name: `Producto ${n}`, description: '',
  basePriceCents: 1000, promotionalPriceCents: null, promotionStartsAt: null, promotionEndsAt: null,
  imagePath: null, available: true, featured: false, sortOrder: n, quantityPrices: [], optionGroups: [],
})
const row = (n: number, quantity: number): RepeatSource['items'][number] => ({
  name: `Producto ${n}`, productId: id(n), quantity, lineTotalCents: quantity * 1000, optionIds: [],
})
const source = (items: RepeatSource['items']): RepeatSource => ({
  actionId: id(99), serverNow: '2026-12-11T20:00:00Z', minimumOrderCents: 5000,
  currencyCode: 'ARS', locale: 'es-AR', stockCaps: [], items,
})

describe('merchandise from a prior store confirmation', () => {
  it('uses active catalog promos and merges equivalent lines without copying notes', () => {
    const current = {
      ...product(1), promotionalPriceCents: 800, promotionEndsAt: '2026-12-11T21:00:00Z',
      quantityThreshold: { minimumQuantity: 3, unitPriceCents: 700 },
    }
    const result = buildRepeatReview(source([row(1, 1), row(1, 2)]), [current])
    expect(result.rows).toEqual([expect.objectContaining({
      previousTotal: 3000, previousQuantity: 3, total: 2100,
      line: expect.objectContaining({ quantity: 3, notes: '', unitPriceCents: 800 }),
    })])
    expect(result.minimum).toBe(5000)
  })

  it('uses a single quantity allowance per SKU across configurations and explains missing options or products', () => {
    const optionId = id(74)
    const current = {
      ...product(1), optionGroups: [{
        id: id(75), name: 'Envase', required: false, minSelect: 0, maxSelect: 1, sortOrder: 0,
        options: [{ id: optionId, name: 'Vidrio', priceDeltaCents: 25, sortOrder: 0 }],
      }],
    }
    const input = source([row(1, 4), { ...row(1, 4), optionIds: [optionId] }, { ...row(1, 1), optionIds: [null] }, row(2, 1)])
    const result = buildRepeatReview({ ...input, stockCaps: [{ productId: current.id, quantity: 5 }] }, [current])
    expect(result.rows.map(({ line }) => [line.quantity, line.selectedOptions.length])).toEqual([[4, 0], [1, 1]])
    expect(result.notices.map(({ reason }) => reason)).toEqual([
      'Disponibilidad actual: se incluyen 1 de 4 unidades.',
      'Cambiaron las opciones. Revisalas en la ficha del producto.',
      'El producto ya no está publicado.',
    ])
  })

  it('reads a full 900-row historical order and independent cart stock, without using old limits', () => {
    const catalog = Array.from({ length: 900 }, (_, n) => product(n + 1))
    const items = catalog.map((_, n) => row(n + 1, 1))
    const stockCaps = Array.from({ length: 1800 }, (_, n) => ({ productId: id(n + 1), quantity: 1 }))
    const data = sourceSchema.parse({ ...source(items), stockCaps, maxOrderUnits: 900 })
    const review = buildRepeatReview(data, catalog)
    expect(review.rows).toHaveLength(900)
    expect(review).toMatchObject({ totalUnits: 900, blocked: false, notices: [], subtotal: 900000 })
    expect(buildRepeatReview({ ...data, maxOrderUnits: 100 }, catalog).rows).toHaveLength(100)
    expect(buildRepeatReview({ ...data, maxOrderUnits: null }, catalog).rows).toHaveLength(100)
    expect(sourceSchema.safeParse({ ...data, maxOrderUnits: 901 }).success).toBe(false)
    expect(sourceSchema.safeParse({ ...data, items: [...items, row(901, 1)] }).success).toBe(false)
  })

  it('reviews a single 900-unit line at the active store capacity, including a later reduction', () => {
    const data = sourceSchema.parse({ ...source([row(1, 900)]), maxOrderUnits: 900 })
    expect(buildRepeatReview(data, [product(1)])).toMatchObject({ totalUnits: 900, addedUnits: 900, notices: [] })
    const reduced = buildRepeatReview({ ...data, maxOrderUnits: 120 }, [product(1)])
    expect(reduced).toMatchObject({ totalUnits: 120, addedUnits: 120 })
    expect(reduced.notices[0]?.reason).toMatch(/120 de 900/)
    expect(data.items[0]?.quantity).toBe(900)
  })

  it('attributes a tie between the redacted stock and order limits to the order limit', () => {
    const data = { ...source([row(1, 300)]), stockCaps: [{ productId: id(1), quantity: 100 }] }
    const review = buildRepeatReview(data, [product(1)])
    expect(review.notices[0]?.reason).toContain('Límite de 100 unidades')
  })

  it('accepts a 26th line and caps only the total units for stores without inventory', () => {
    const catalog = Array.from({ length: 26 }, (_, index) => product(index + 1))
    const lines = catalog.map((_, index) => row(index + 1, 1))
    const reviewed = buildRepeatReview(source(lines), catalog)
    expect(reviewed.rows).toHaveLength(26)
    expect(reviewed.notices).toHaveLength(0)
    const unitsLimited = buildRepeatReview(source([row(1, 90), row(2, 20)]), catalog)
    expect(unitsLimited.totalUnits).toBe(100)
    expect(unitsLimited.rows[1]?.line.quantity).toBe(10)
  })
})
