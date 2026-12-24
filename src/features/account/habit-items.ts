import type { CartLine } from '../../types/domain'
import { MAX_ORDER_LINES, MAX_ORDER_UNITS, orderLimitsText } from '../cart/cartOrderLimits'
import type { RepeatSource } from '../checkout/repeat-order'
import type { HabitItem } from './api'

export type HabitRow = RepeatSource['items'][number]

// A habit contains merchandise only. Prices and personal notes are never sent
// back as input, even when the starting point was a historical order.
export function habitItems(rows: readonly HabitRow[]): HabitItem[] {
  if (!rows.length) throw new Error('Agregá al menos un producto al habitual.')
  if (rows.length > MAX_ORDER_LINES || rows.reduce((sum, row) => sum + row.quantity, 0) > MAX_ORDER_UNITS) {
    throw new Error(orderLimitsText)
  }
  return rows.map(({ productId, quantity, optionIds, name }) => {
    const selected = optionIds.filter(id => id !== null)
    if (!productId || selected.length !== optionIds.length) {
      throw new Error(`Revisá o quitá ${name} antes de guardar.`)
    }
    return { productId, quantity, optionIds: selected }
  })
}

function rowKey(row: HabitRow) {
  return JSON.stringify([row.productId, [...row.optionIds].sort()])
}

export function groupHabitRows(rows: readonly HabitRow[]) {
  const groups = new Map<string, HabitRow>()
  rows.forEach((row, index) => {
    const key = row.productId && !row.optionIds.includes(null) ? rowKey(row) : String(index)
    const previous = groups.get(key)
    groups.set(key, previous ? { ...previous, quantity: previous.quantity + row.quantity } : row)
  })
  return [...groups.values()]
}

export function setHabitLine(rows: readonly HabitRow[], line: CartLine, index?: number) {
  const item: HabitRow = {
    name: line.productName,
    productId: line.productId,
    optionIds: line.selectedOptions.map(option => option.id),
    quantity: line.quantity,
    lineTotalCents: 0,
  }
  const next = groupHabitRows(index === undefined ? [...rows, item] : rows.map((row, i) => i === index ? item : row))
  if (next.some(row => row.quantity > MAX_ORDER_UNITS)) {
    throw new Error(`Con esta cantidad, ${item.name} supera el límite de ${MAX_ORDER_UNITS} unidades.`)
  }
  return next
}
