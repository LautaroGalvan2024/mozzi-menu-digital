import { describe, expect, it } from 'vitest'
import type { z } from 'zod'
import { candidateSchema, initialFilters, inventoryPolicy, matchesProduct, productSchema, saleStatus } from './product-filters'

const now = new Date('2026-12-15T02:45:00Z')
const product = {
  id: '37000000-0000-4000-8000-000000000001',
  name: 'Café molido 250 g', code: 'CAF-250', active: true, available: true, featured: false, sort_order: 3,
  category_id: '37000000-0000-4000-8000-000000000002', categories: { name: 'Almacén', active: true },
  product_families: null, image_path: null, inventory_balances: [],
  base_price_cents: '100000', promotional_price_cents: null, promotion_starts_at: null, promotion_ends_at: null,
  quantity_threshold_minimum: null, quantity_threshold_unit_price_cents: null, product_quantity_prices: [],
}

type ProductChanges = Partial<z.input<typeof candidateSchema>>

function candidate(changes: ProductChanges = {}) {
  return candidateSchema.parse({ ...product, ...changes })
}

const available = { ...initialFilters, availability: 'available' } as const
const unavailable = { ...initialFilters, availability: 'unavailable' } as const
const noStock = { ...initialFilters, noStock: true }
const offer = { ...initialFilters, offer: true }

describe('Disponibilidad de los productos del comercio', () => {
  it.each([
    { changes: { active: false }, reason: 'Oculto' },
    { changes: { categories: { active: false } }, reason: 'Categoría oculta' },
    { changes: { categories: null }, reason: 'Categoría oculta' },
    { changes: { product_families: { active: false, image_path: null } }, reason: 'Ficha oculta' },
    { changes: { available: false }, reason: 'No disponible' },
  ])('conserva el motivo «$reason» aunque el SKU tenga saldo', ({ changes, reason }) => {
    const row = candidate({ ...changes, inventory_balances: [{ on_hand: 6, reserved: 5 }] })
    expect(saleStatus(row, 'tracked')).toBe(reason)
    expect(matchesProduct(row, available, 'tracked', now)).toBe(false)
    expect(matchesProduct(row, unavailable, 'tracked', now)).toBe(true)
    expect(matchesProduct(row, noStock, 'tracked', now)).toBe(false)
  })

  it.each([
    { balance: null, depleted: false },
    { balance: [], depleted: false },
    { balance: { on_hand: '10', reserved: '9' }, depleted: false },
    { balance: [{ on_hand: 7, reserved: 7 }], depleted: true },
    { balance: { on_hand: '0', reserved: '0' }, depleted: true },
  ])('distingue un SKU sin seguimiento del saldo libre agotado con $balance', ({ balance, depleted }) => {
    const row = productSchema.parse({ ...product, inventory_balances: balance })
    const policy = inventoryPolicy({ inventory_mode: 'enforced', inventory_cutover_id: null })
    expect(saleStatus(row, policy)).toBe(depleted ? 'Sin stock' : 'Disponible')
    expect(matchesProduct(row, available, policy, now)).toBe(!depleted)
    expect(matchesProduct(row, unavailable, policy, now)).toBe(depleted)
    expect(matchesProduct(row, noStock, policy, now)).toBe(depleted)
  })

  it.each([
    { mode: 'never_enabled', countId: null, reason: 'Disponible' },
    { mode: 'paused', countId: null, reason: 'Inventario pausado' },
    { mode: 'enforced', countId: product.id, reason: 'Inventario en recuento' },
  ] as const)('ignora saldos anteriores cuando el estado es «$reason»', ({ mode, countId, reason }) => {
    const policy = inventoryPolicy({ inventory_mode: mode, inventory_cutover_id: countId })
    const row = candidate({ inventory_balances: [{ on_hand: 0, reserved: 0 }] })
    expect(saleStatus(row, policy)).toBe(reason)
    expect(matchesProduct(row, available, policy, now)).toBe(reason === 'Disponible')
    expect(matchesProduct(row, noStock, policy, now)).toBe(false)
  })

  it('reconoce la foto heredada de la ficha cuando la variante no tiene foto propia', () => {
    const filters = { ...available, noPhoto: true }
    const family = { active: true, image_path: 'products/cafe.webp' }
    expect(matchesProduct(candidate({ product_families: family }), filters, 'untracked', now)).toBe(false)
    expect(matchesProduct(candidate({ product_families: { ...family, image_path: null } }), filters, 'untracked', now)).toBe(true)
    expect(matchesProduct(candidate(), filters, 'untracked', now)).toBe(true)
  })
})

describe('Oferta activa', () => {
  it.each([
    { instant: '2026-12-15T02:29:59.999Z', expected: false },
    { instant: '2026-12-15T02:30:00.000Z', expected: true },
    { instant: '2026-12-15T03:29:59.999Z', expected: true },
    { instant: '2026-12-15T03:30:00.000Z', expected: false },
  ])('respeta el inicio inclusivo y el fin exclusivo de una oferta que cruza la medianoche argentina en $instant', ({ instant, expected }) => {
    const row = candidate({
      promotional_price_cents: '90000',
      promotion_starts_at: '2026-12-14T23:30:00-03:00',
      promotion_ends_at: '2026-12-15T00:30:00-03:00',
    })
    expect(matchesProduct(row, offer, 'untracked', new Date(instant))).toBe(expected)
  })

  it('exige un ahorro real en precio unitario o mayorista', () => {
    const isOffer = (changes: ProductChanges) => matchesProduct(candidate(changes), offer, 'tracked', now)
    expect(isOffer({ promotional_price_cents: 100000 })).toBe(false)
    expect(isOffer({ promotional_price_cents: 95000 })).toBe(true)
    expect(isOffer({ quantity_threshold_minimum: 6, quantity_threshold_unit_price_cents: 100001 })).toBe(false)
    expect(isOffer({ quantity_threshold_minimum: 6, quantity_threshold_unit_price_cents: 99999 })).toBe(true)
  })

  it.each([
    { total: 300000, active: true, discounted: false },
    { total: 310000, active: true, discounted: false },
    { total: 270000, active: false, discounted: false },
    { total: 270000, active: true, discounted: true },
  ])('revisa el ahorro del pack de tres a $total con active=$active', ({ total, active, discounted }) => {
    const row = candidate({ product_quantity_prices: [{ quantity: 3, total_price_cents: total, active }] })
    expect(matchesProduct(row, offer, 'tracked', now)).toBe(discounted)
  })
})
