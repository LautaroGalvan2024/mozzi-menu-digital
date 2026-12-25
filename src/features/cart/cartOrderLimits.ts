import { ABSOLUTE_MAX_UNITS, MAX_MENU_LINES, MAX_ORDER_UNITS } from '../../lib/order-limits'

export { ABSOLUTE_MAX_UNITS, MAX_ORDER_UNITS }

export type OrderLimits = Readonly<{ maxLines: number | null; maxUnits: number }>
export const DEFAULT_ORDER_LIMITS: OrderLimits = { maxLines: null, maxUnits: MAX_ORDER_UNITS }
export const MENU_ORDER_LIMITS: OrderLimits = { maxLines: MAX_MENU_LINES, maxUnits: MAX_ORDER_UNITS }

export function isCustomLimit(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= ABSOLUTE_MAX_UNITS
}

/** Store capacity is always expressed in units. Legacy metadata defaults to 100. */
export function orderLimitsFor(maxUnits?: number | null): OrderLimits {
  return isCustomLimit(maxUnits) ? { maxLines: null, maxUnits } : DEFAULT_ORDER_LIMITS
}

export function exceedsOrderLimits(limits: OrderLimits, lines: number, units: number) {
  return units > limits.maxUnits || (limits.maxLines !== null && lines > limits.maxLines)
}

export function describeOrderLimits({ maxLines, maxUnits }: OrderLimits) {
  const lines = maxLines === null ? '' : `${maxLines} renglones y `
  return `Hasta ${lines}${maxUnits} ${maxUnits === 1 ? 'unidad' : 'unidades'} en total por pedido.`
}

export const orderLimitsText = describeOrderLimits(DEFAULT_ORDER_LIMITS)
