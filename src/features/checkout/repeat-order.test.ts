import { describe, expect, it } from 'vitest'
import type { PublicProduct } from '../../types/domain'
import { buildRepeatReview, type RepeatSource } from './repeat-order'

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

  it('limits legacy orders by canonical rows and total units without imposing a stock cap on untracked stores', () => {
    const catalog = Array.from({ length: 26 }, (_, index) => product(index + 1))
    const lines = catalog.map((_, index) => row(index + 1, 1))
    const rowsLimited = buildRepeatReview(source(lines), catalog)
    expect(rowsLimited.rows).toHaveLength(25)
    expect(rowsLimited.notices[0]?.reason).toMatch(/25 renglones/)
    const unitsLimited = buildRepeatReview(source([row(1, 90), row(2, 20)]), catalog)
    expect(unitsLimited.totalUnits).toBe(100)
    expect(unitsLimited.rows[1]?.line.quantity).toBe(10)
  })
})
