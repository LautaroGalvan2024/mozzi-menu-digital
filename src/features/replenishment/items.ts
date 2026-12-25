import { z } from 'zod'
import type { CartLine } from '../../types/domain'
import { ABSOLUTE_MAX_UNITS } from '../cart/cartOrderLimits'
import { sourceSchema } from '../checkout/repeat-order'

export const MAX_LIST_ITEMS = 100

const itemSchema = z.object({
  productId: z.uuid(),
  quantity: z.number().int().min(1).max(ABSOLUTE_MAX_UNITS),
  optionIds: z.array(z.uuid()).max(30).refine(ids => new Set(ids).size === ids.length),
})
export type ListItem = z.infer<typeof itemSchema>

export function listItemKey(item: Pick<ListItem, 'productId' | 'optionIds'>) {
  return JSON.stringify([item.productId, [...item.optionIds].sort()])
}

function distinctItems(items: ListItem[]) {
  return new Set(items.map(listItemKey)).size === items.length
}

// Strip client-side prices, names and notes before the request. An empty list
// is a valid edit. The current store limits only apply to a reviewed basket.
export const inputSchema = z.array(itemSchema).max(MAX_LIST_ITEMS).refine(distinctItems)
export const storedItemsSchema = z.array(sourceSchema.shape.items.element.extend(itemSchema.shape))
  .max(MAX_LIST_ITEMS).refine(distinctItems)

export function fromCartLine(line: CartLine): ListItem {
  return {
    productId: line.productId,
    quantity: line.quantity,
    optionIds: line.selectedOptions.map(option => option.id).sort(),
  }
}

/** Importing again neither replaces usual quantities nor increments them. */
export function combineItems(existing: readonly ListItem[], incoming: readonly ListItem[]): ListItem[] {
  const result = new Map<string, ListItem>()
  for (const item of [...existing, ...incoming]) {
    const key = listItemKey(item)
    if (!result.has(key)) result.set(key, item)
  }
  return [...result.values()]
}
