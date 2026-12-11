import { useQuery } from '@tanstack/react-query'
import { z } from 'zod'
import { supabase } from '../../lib/supabase/client'

const preparationState = z.enum(['pending', 'prepared', 'shortage'])
const preparationItem = z.object({
  orderItemId: z.string().uuid(),
  state: preparationState,
  revision: z.number().int().nonnegative(),
  updatedAt: z.iso.datetime({ offset: true }).nullable(),
  updatedBy: z.string().uuid().nullable(),
})
const preparationResponse = z.object({ enabled: z.boolean(), items: z.array(preparationItem) })
const saveResponse = z.object({ outcome: z.enum(['saved', 'conflict']), item: preparationItem })
const queueEntry = z.object({
  orderId: z.string().uuid(),
  prepared: z.number().int().nonnegative(),
  shortages: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
}).refine(entry => entry.prepared + entry.shortages <= entry.total)
const queueResponse = z.object({ enabled: z.boolean(), orders: z.array(queueEntry) })

export type PreparationState = z.infer<typeof preparationState>
export type PreparationItem = z.infer<typeof preparationItem>
export type PreparationSummary = z.infer<typeof queueEntry>
export type PreparationResponse = z.infer<typeof preparationResponse>

export const preparationDetailKey = (restaurantId: string, orderId: string) => ['shared-order-preparation', restaurantId, orderId] as const
export const preparationQueueKey = (restaurantId?: string) => ['shared-order-preparation-queue', restaurantId] as const

export function useSharedOrderPreparation(restaurantId: string, orderId: string, opened: boolean) {
  return useQuery<PreparationResponse>({
    queryKey: preparationDetailKey(restaurantId, orderId),
    enabled: opened,
    retry: false,
    refetchInterval: query => query.state.data?.enabled ? 15_000 : false,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.rpc('get_shared_order_preparation', {
        p_restaurant_id: restaurantId,
        p_order_id: orderId,
      }).abortSignal(signal)
      if (error) throw error
      return preparationResponse.parse(data)
    },
  })
}

export function useSharedPreparationQueue(restaurantId: string | undefined, orderIds: string[]) {
  return useQuery<z.infer<typeof queueResponse>>({
    queryKey: [...preparationQueueKey(restaurantId), orderIds],
    enabled: Boolean(restaurantId && orderIds.length),
    staleTime: 5_000,
    retry: false,
    refetchInterval: query => query.state.data?.enabled ? 30_000 : false,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.rpc('get_shared_order_preparation_queue', {
        p_restaurant_id: restaurantId!,
        p_order_ids: orderIds,
      }).abortSignal(signal)
      if (error) throw error
      return queueResponse.parse(data)
    },
  })
}

export async function savePreparationItem(restaurantId: string, orderId: string, current: PreparationItem, state: PreparationState) {
  const { data, error } = await supabase.rpc('set_shared_order_preparation_item', {
    p_restaurant_id: restaurantId,
    p_order_id: orderId,
    p_order_item_id: current.orderItemId,
    p_state: state,
    p_expected_revision: current.revision,
  })
  if (error) throw error
  const result = saveResponse.parse(data)
  if (result.item.orderItemId !== current.orderItemId) throw new Error('Preparación de ítem inválida.')
  return result
}
