import { z } from 'zod'
import { sourceSchema, type RepeatSource } from '../checkout/repeat-order'
import { accountCall, successSchema } from './client'

const historySchema = z.object({
  orders: z.array(z.object({
    actionId: z.uuid(), displayNumber: z.string(), createdAt: z.iso.datetime({ offset: true }),
    totalCents: z.number().int().nonnegative(), currencyCode: z.string(), locale: z.string(),
    status: z.string(), items: sourceSchema.shape.items,
  })),
  habits: z.array(z.object({
    id: z.uuid(), name: z.string(), version: z.number().int().positive(), items: sourceSchema.shape.items,
  })),
  hasMore: z.boolean(),
})
type History = z.infer<typeof historySchema>
export type OrderSummary = History['orders'][number]
export type Habit = History['habits'][number]
export type HabitItem = { productId: string; quantity: number; optionIds: string[] }
type List = { action: 'history'; offset: number }
type Source = { action: 'source'; actionId?: string; habitId?: string; cartProductIds: string[] }
type Edit =
  | { action: 'saveHabit'; id?: string; version?: number; createKey?: string; name: string; items: HabitItem[] }
  | { action: 'deleteHabit'; id: string; version: number }
type Saved = { ok: true }

export function historyRequest(slug: string, token: string, onError: (error: unknown) => void) {
  function request(input: List): Promise<History>
  function request(input: Source): Promise<RepeatSource>
  function request(input: Edit): Promise<Saved>
  async function request(input: List | Source | Edit): Promise<History | RepeatSource | Saved> {
    try {
      if (input.action === 'history') return await accountCall(slug, input, historySchema, token)
      if (input.action === 'source') return await accountCall(slug, input, sourceSchema, token)
      return await accountCall(slug, input, successSchema, token)
    } catch (error) {
      onError(error)
      throw error
    }
  }
  return request
}
export type AccountRequest = ReturnType<typeof historyRequest>
