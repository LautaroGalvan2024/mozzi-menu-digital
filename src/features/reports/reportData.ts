import { useQuery } from '@tanstack/react-query'
import { z } from 'zod'
import { queryKeys } from '../../lib/queryKeys'
import { supabase } from '../../lib/supabase/client'
import { isCalendarDate } from '../delivery/delivery-schedule'

const count = z.number().int().nonnegative()
const cents = z.string().regex(/^\d+$/)
const currency = z.string().regex(/^[A-Z]{3}$/)
const date = z.iso.date()
const totals = z.object({
  deliveries: count,
  amounts: z.array(z.object({ currency, amountCents: cents, deliveries: count })),
})
const reportSchema = z.object({
  from: date, to: date, previousFrom: date, previousTo: date, timezone: z.string(),
  bucket: z.enum(['day', 'week']), current: totals, previous: totals,
  series: z.array(z.object({ from: date, to: date, currency, amountCents: cents })),
  products: z.array(z.object({
    name: z.string(), sku: z.string(), variant: z.record(z.string(), z.string()), units: count,
  })),
})
const attentionSchema = z.object({
  today: date, count,
  rows: z.array(z.object({
    id: z.uuid(), number: z.string(), customer: z.string(),
    status: z.enum(['accepted', 'generated', 'whatsapp_opened']), estimatedDate: date.nullable(),
  })),
})

const duration = z.object({ eligible: count, samples: count, averageSeconds: count.nullable() })
const storeOperationsSchema = z.object({
  acceptance: duration,
  delivery: duration,
  collection: z.array(z.object({ currency, amountCents: cents.nullable(), recorded: count, unrecorded: count, notApplicable: count })),
})
const storeAttentionSchema = z.object({
  zones: z.array(z.object({ id: z.uuid().nullable(), name: z.string(), total: count, withEstimate: count, withoutEstimate: count })),
  shortages: z.object({
    enabled: z.boolean(), orders: count, lines: count,
    products: z.array(z.object({ name: z.string(), sku: z.string(), variant: z.record(z.string(), z.string()), lines: count })),
  }),
})

export type StoreOperations = z.infer<typeof storeOperationsSchema>
export type StoreAttention = z.infer<typeof storeAttentionSchema>

export type DeliveryReport = z.infer<typeof reportSchema>
export type DateRange = { from: string; to: string }
export type AttentionGroup = 'today' | 'upcoming' | 'undated'
export const attentionPageSize = 10
const calendarDayMs = 86_400_000

export function useDeliveryReport(restaurantId: string, range: DateRange) {
  return useQuery({
    queryKey: ['delivery-report', restaurantId, range.from, range.to],
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.rpc('get_delivery_report', {
        p_restaurant_id: restaurantId, p_from: range.from, p_to: range.to,
      }).abortSignal(signal)
      if (error) throw new Error('No se pudieron cargar las entregas del período.')
      return reportSchema.parse(data)
    },
  })
}

export function useDeliveryAttention(restaurantId: string, group: AttentionGroup, offset: number, today: string) {
  return useQuery({
    queryKey: ['delivery-attention', restaurantId, group, offset, today],
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.rpc('get_delivery_attention', {
        p_restaurant_id: restaurantId, p_group: group, p_offset: offset,
      }).abortSignal(signal)
      if (error) throw new Error('No se pudieron cargar los pedidos por atender.')
      return attentionSchema.parse(data)
    },
    refetchInterval: 60_000,
  })
}



export function useStoreOperationsReport(restaurantId: string, range: DateRange, enabled: boolean) {
  return useQuery({
    queryKey: ['store-operations-report', restaurantId, range.from, range.to],
    enabled,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.rpc('get_store_operations_report', {
        p_restaurant_id: restaurantId, p_from: range.from, p_to: range.to,
      }).abortSignal(signal)
      if (error) throw new Error('No se pudieron cargar los tiempos y cobros.')
      return storeOperationsSchema.parse(data)
    },
  })
}

export function useStoreOperationsAttention(restaurantId: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.storeOperationsAttention(restaurantId),
    enabled,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.rpc('get_store_operations_attention', { p_restaurant_id: restaurantId }).abortSignal(signal)
      if (error) throw new Error('No se pudo cargar la situación actual de la tienda.')
      return storeAttentionSchema.parse(data)
    },
    refetchInterval: 60_000,
  })
}

export function formatDuration(seconds: number, locale: string) {
  const format = new Intl.NumberFormat(locale)
  if (seconds < 60) return format.format(seconds) + ' s'
  const minutes = Math.round(seconds / 60)
  const hours = Math.floor(minutes / 60)
  const days = Math.floor(hours / 24)
  const parts = [days && format.format(days) + ' d', hours % 24 && format.format(hours % 24) + ' h',
    minutes % 60 && format.format(minutes % 60) + ' min']
  return parts.filter(Boolean).join(' ')
}

export function rangeError({ from, to }: DateRange) {
  if (!isCalendarDate(from) || !isCalendarDate(to)) return 'Completá las dos fechas.'
  if (from > to) return 'Desde debe ser anterior o igual a Hasta.'
  const duration = Date.parse(to) - Date.parse(from) + calendarDayMs
  if (duration > 366 * calendarDayMs) return 'Elegí un período de hasta 366 días.'
  if (Date.parse(from) - duration < Date.parse('0001-01-01')) return 'Elegí un período con fechas de comparación válidas.'
  return null
}

export function previousRange({ from, to }: DateRange): DateRange {
  // Parse ISO calendar labels in UTC so daylight-saving transitions never change their distance.
  const start = Date.parse(from)
  const duration = Date.parse(to) - start + calendarDayMs
  return {
    from: new Date(start - duration).toISOString().slice(0, 10),
    to: new Date(start - calendarDayMs).toISOString().slice(0, 10),
  }
}

export function formatRange(range: DateRange, locale: string, year = false) {
  const formatter = new Intl.DateTimeFormat(locale, {
    day: 'numeric', month: 'short', ...(year && { year: 'numeric' }), timeZone: 'UTC',
  })
  return formatter.formatRange(new Date(range.from), new Date(range.to))
}

export function averageCents(amount: bigint, deliveries: number) {
  if (deliveries === 0) return null
  const count = BigInt(deliveries)
  return (amount + count / 2n) / count
}

export function changeLabel(current: bigint | null, previous: bigint | null, locale: string) {
  if (current === null || previous === null || previous === 0n) return null
  const change = current - previous
  if (change === 0n) return 'Sin variación'
  const absolute = change < 0n ? -change : change
  const tenths = (absolute * 1000n + previous / 2n) / previous
  if (tenths === 0n) return change > 0n ? '+<0,1 %' : '−<0,1 %'
  const percentage = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 })
    .format(`${tenths / 10n}.${tenths % 10n}` as `${number}`)
  return `${change > 0n ? '+' : '−'}${percentage} %`
}
