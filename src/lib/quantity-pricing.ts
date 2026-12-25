import { ABSOLUTE_MAX_UNITS } from './order-limits'
import type { CartLine, QuantityPrice, QuantityThreshold } from '../types/domain'

export interface QuantityPricingBreakdown {
  productSubtotalCents: number
  optionsSubtotalCents: number
  totalCents: number
  appliedQuantityPrices: Array<QuantityPrice & { uses: number }>
  appliedQuantityThreshold?: QuantityThreshold
}

interface PricingBundle extends QuantityPrice {
  isUnit: boolean
}

interface PriceStep {
  cost: number
  bundle: PricingBundle | null
}

function assertSafeMoney(value: number, label: string) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label} debe ser un entero no negativo.`)
  }
}

/**
 * Finds the cheapest exact combination of unit prices and reusable quantity rules.
 * Option deltas deliberately stay outside bundles and are charged once per unit.
 */
export function calculateQuantityPricing({
  quantity,
  unitPriceCents,
  quantityPrices,
  quantityThreshold = null,
  optionUnitCents = 0,
}: {
  quantity: number
  unitPriceCents: number
  quantityPrices: readonly QuantityPrice[]
  quantityThreshold?: QuantityThreshold | null
  optionUnitCents?: number
}): QuantityPricingBreakdown {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > ABSOLUTE_MAX_UNITS) {
    throw new RangeError('La cantidad debe ser un entero entre 1 y ' + ABSOLUTE_MAX_UNITS + '.')
  }
  assertSafeMoney(unitPriceCents, 'El precio unitario')
  assertSafeMoney(optionUnitCents, 'El adicional unitario')

  if (quantityThreshold) {
    if (!Number.isInteger(quantityThreshold.minimumQuantity) || quantityThreshold.minimumQuantity < 2 || quantityThreshold.minimumQuantity > 100) {
      throw new RangeError('La cantidad mínima debe estar entre 2 y 100.')
    }
    assertSafeMoney(quantityThreshold.unitPriceCents, 'El precio unitario por cantidad')
    const applied = quantity >= quantityThreshold.minimumQuantity && quantityThreshold.unitPriceCents < unitPriceCents
    const productSubtotalCents = quantity * (applied ? quantityThreshold.unitPriceCents : unitPriceCents)
    const optionsSubtotalCents = quantity * optionUnitCents
    const totalCents = productSubtotalCents + optionsSubtotalCents
    assertSafeMoney(productSubtotalCents, 'El subtotal del producto')
    assertSafeMoney(optionsSubtotalCents, 'El subtotal de adicionales')
    assertSafeMoney(totalCents, 'El total de la línea')
    return { productSubtotalCents, optionsSubtotalCents, totalCents, appliedQuantityPrices: [], ...(applied ? { appliedQuantityThreshold: quantityThreshold } : {}) }
  }

  const bundles: PricingBundle[] = [{ quantity: 1, totalPriceCents: unitPriceCents, isUnit: true }]
  const seenQuantities = new Set<number>()
  for (const rule of quantityPrices) {
    if (!Number.isInteger(rule.quantity) || rule.quantity < 2 || rule.quantity > 20) {
      throw new RangeError('Las cantidades promocionales deben estar entre 2 y 20.')
    }
    assertSafeMoney(rule.totalPriceCents, 'El precio por cantidad')
    if (seenQuantities.has(rule.quantity)) {
      throw new RangeError('No puede haber cantidades promocionales repetidas.')
    }
    seenQuantities.add(rule.quantity)
    bundles.push({ ...rule, isUnit: false })
  }

  const steps: Array<PriceStep | undefined> = Array.from({ length: quantity + 1 })
  // Keep one back pointer per quantity. Copying every previous bundle
  // on each step would allocate quadratically for large wholesale orders.
  steps[0] = { cost: 0, bundle: null }
  for (let current = 1; current <= quantity; current += 1) {
    for (const bundle of bundles) {
      const previous = steps[current - bundle.quantity]
      if (!previous) continue
      const cost = previous.cost + bundle.totalPriceCents
      assertSafeMoney(cost, 'El subtotal del producto')
      if (!steps[current] || cost < steps[current]!.cost) {
        steps[current] = { cost, bundle }
      }
    }
  }

  const best = steps[quantity]
  if (!best) throw new Error('No se pudo calcular una combinación exacta de precios.')
  const optionsSubtotalCents = optionUnitCents * quantity
  assertSafeMoney(optionsSubtotalCents, 'El subtotal de adicionales')
  const totalCents = best.cost + optionsSubtotalCents
  assertSafeMoney(totalCents, 'El total de la línea')

  const grouped = new Map<number, QuantityPrice & { uses: number }>()
  for (let left = quantity; left > 0;) {
    const bundle = steps[left]!.bundle!
    left -= bundle.quantity
    if (bundle.isUnit) continue
    const current = grouped.get(bundle.quantity)
    grouped.set(bundle.quantity, {
      quantity: bundle.quantity,
      totalPriceCents: bundle.totalPriceCents,
      uses: (current?.uses ?? 0) + 1,
    })
  }

  return {
    productSubtotalCents: best.cost,
    optionsSubtotalCents,
    totalCents,
    appliedQuantityPrices: [...grouped.values()].sort((left, right) => left.quantity - right.quantity),
  }
}

function linePricingInput(line: CartLine) {
  return {
    quantity: line.quantity,
    unitPriceCents: line.unitPriceCents,
    quantityPrices: line.quantityPrices,
    quantityThreshold: line.quantityThreshold ?? null,
    optionUnitCents: line.selectedOptions.reduce(
      (total, option) => total + option.priceDeltaCents,
      0,
    ),
  }
}

export function calculateCartLinePricing(line: CartLine) {
  return calculateQuantityPricing(linePricingInput(line))
}

/** Out-of-range totals must keep the cart editable without displaying a rounded quote. */
export function tryCalculateQuantityPricing(input: Parameters<typeof calculateQuantityPricing>[0]) {
  try {
    return calculateQuantityPricing(input)
  } catch (error) {
    if (!(error instanceof RangeError)) throw error
    return null
  }
}

export function tryCalculateCartLinePricing(line: CartLine) {
  return tryCalculateQuantityPricing(linePricingInput(line))
}

export function tryCalculateCartLineTotal(line: CartLine) {
  return tryCalculateCartLinePricing(line)?.totalCents ?? null
}

export function calculateCartLineTotal(line: CartLine) {
  return calculateCartLinePricing(line).totalCents
}

/**
 * Only exposes rules that are a real saving at the current unit price and whose
 * advertised total is the canonical cheapest total for that exact quantity.
 * A scheduled product promotion can temporarily make an older bundle obsolete.
 */
export function effectiveQuantityPrices(
  unitPriceCents: number,
  quantityPrices: readonly QuantityPrice[],
) {
  return quantityPrices.filter((rule) => (
    rule.totalPriceCents < unitPriceCents * rule.quantity
    && calculateQuantityPricing({
      quantity: rule.quantity,
      unitPriceCents,
      quantityPrices,
    }).productSubtotalCents === rule.totalPriceCents
  ))
}

export function cartLineConfigurationKey(line: Pick<CartLine, 'productId' | 'notes' | 'selectedOptions'>) {
  return JSON.stringify({
    productId: line.productId,
    notes: line.notes.trim(),
    optionIds: line.selectedOptions.map((option) => option.id).sort(),
  })
}
