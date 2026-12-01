import { z } from 'zod'
import { supabase } from '../../lib/supabase/client'
import { parsePriceCents } from '../../lib/money'
import { dateTimeInZone } from '../campaigns/campaigns'

export const selectionLimit = 5000
export const pageSize = 25
export const priceTargets = {
  base: 'Precio habitual por unidad',
  promo: 'Precio promocional y vigencia',
  threshold: 'Precio mayorista por unidad desde un mínimo',
  bundle: 'Precio total de un pack',
} as const
export type PriceTarget = keyof typeof priceTargets
export const changeLabels = {
  base_increase_percent: 'Aumentar por porcentaje',
  base_decrease_percent: 'Bajar por porcentaje',
  base_increase_fixed: 'Sumar un importe fijo',
  base_decrease_fixed: 'Restar un importe fijo',
  base_set: 'Establecer un mismo importe',
  promo_set: 'Establecer un precio promocional',
  promo_discount_percent: 'Calcular una oferta con descuento sobre el precio habitual',
  promo_dates: 'Cambiar la vigencia de la oferta',
  promo_clear: 'Quitar la oferta',
} as const

export type ChangeKind = keyof typeof changeLabels
const actionSchema = z.object({
  kind: z.enum(Object.keys(changeLabels) as [ChangeKind, ...ChangeKind[]]), value: z.number().optional(),
  target: z.enum(['threshold', 'bundle']).optional(), quantity: z.number().int().min(2).max(20).optional(),
  startsAt: z.string().nullable().optional(), endsAt: z.string().nullable().optional(),
})
export type PriceAction = z.infer<typeof actionSchema>
export function makePriceAction(kind: ChangeKind, input: string, start: string, end: string, timezone: string, target: PriceTarget, packSize: string): PriceAction {
  if (kind === 'promo_clear') return { kind }
  if (kind === 'promo_dates') {
    const startsAt = dateTimeInZone(start, timezone)
    const endsAt = dateTimeInZone(end, timezone)
    if (startsAt && endsAt && endsAt <= startsAt) throw new Error('El final de la oferta debe ser posterior al inicio.')
    return { kind, startsAt, endsAt }
  }
  const quantity = Number(packSize)
  if (target === 'bundle' && (!Number.isInteger(quantity) || quantity < 2 || quantity > 20)) {
    throw new Error('Elegí la cantidad de unidades del pack que querés modificar.')
  }
  const pricing = target === 'bundle' ? { target, quantity } : target === 'threshold' ? { target } : {}
  if (kind.endsWith('_percent')) {
    const limit = kind === 'base_increase_percent' ? 10_000 : 100
    const value = Number(input.trim().replace(',', '.'))
    if (!/^\d+(?:[.,]\d{1,2})?$/.test(input.trim()) || value <= 0 || value > limit) {
      throw new Error(`Ingresá un porcentaje mayor que cero y hasta ${limit}, con hasta dos decimales.`)
    }
    return { kind, value, ...pricing }
  }
  const value = parsePriceCents(input)
  if (value === null) throw new Error('Revisá el importe. Podés escribir, por ejemplo, 1250 o 1.250,50.')
  if (value === 0 && kind.endsWith('_fixed')) throw new Error('Ingresá un importe mayor que cero para ajustar el precio.')
  return { kind, value, ...pricing }
}

const count = z.number().int().nonnegative()
const prices = z.object({
  basePriceCents: count, promotionalPriceCents: count.nullable(),
  promotionStartsAt: z.string().nullable(), promotionEndsAt: z.string().nullable(),
  quantityPriceCents: count.nullable().optional(), quantity: z.number().int().nullable().optional(),
})
export type Prices = z.infer<typeof prices>
const previewSchema = z.object({
  token: z.string().min(1), changed: count, unchanged: count, invalid: count,
  items: z.array(z.object({
    id: z.uuid(), code: z.string(), name: z.string(), before: prices, after: prices.nullable(),
    error: z.string().nullable(), hasQuantityPricing: z.boolean(),
  })),
})
export type PricePreview = z.infer<typeof previewSchema>
const receiptSchema = z.object({
  operationId: z.uuid(), status: z.enum(['applied', 'conflict']), updated: count, unchanged: count,
  conflicts: z.array(z.object({ id: z.uuid(), name: z.string(), reason: z.string() })), replayed: z.boolean(),
})
export type PriceReceipt = z.infer<typeof receiptSchema>
export const attemptSchema = z.object({
  operationId: z.uuid(), ids: z.array(z.uuid()).min(1).max(selectionLimit),
  action: actionSchema, token: z.string().min(1), scope: z.string(),
})
export type PriceAttempt = z.infer<typeof attemptSchema>

function requestError(error: { message: string; code: string }) {
  if (error.code === '42501' || /FORBIDDEN|JWT expired/i.test(error.message)) return new Error('Revisá tu sesión y tus permisos para administrar este catálogo.')
  if (error.message.includes('PRICE_SELECTION_INVALID')) return new Error('La selección cambió o incluye un producto que ya no está disponible. Volvé a elegir los productos.')
  if (error.message.includes('PRICE_ACTION_INVALID')) return new Error('Revisá el importe o la vigencia del cambio.')
  return new Error('El servidor no pudo confirmar la operación. Verificá tu conexión y volvé a consultar.')
}

export async function previewChange(restaurantId: string, ids: string[], action: PriceAction) {
  const { data, error } = await supabase.rpc('preview_catalog_price_change', {
    p_restaurant_id: restaurantId, p_product_ids: ids, p_action: action,
  }).abortSignal(AbortSignal.timeout(45000))
  if (error) throw requestError(error)
  const parsed = previewSchema.safeParse(data)
  if (!parsed.success) throw new Error('La vista previa llegó incompleta. Volvé a solicitarla.')
  const preview = parsed.data
  const expected = new Set(ids)
  if (preview.items.length !== expected.size || preview.changed + preview.unchanged + preview.invalid !== ids.length
    || preview.items.some(row => !expected.delete(row.id) || (!row.after && !row.error))) {
    throw new Error('La vista previa no coincide con la selección. Volvé a solicitarla.')
  }
  if (action.target && preview.items.some(row => !row.error && (
    row.before.quantityPriceCents == null || row.after?.quantityPriceCents == null ||
    row.before.quantity == null || row.after.quantity !== row.before.quantity ||
    (action.target === 'bundle' && row.after.quantity !== action.quantity) ||
    row.before.basePriceCents !== row.after.basePriceCents || row.before.promotionalPriceCents !== row.after.promotionalPriceCents
  ))) throw new Error('La vista previa no confirma la tarifa por cantidad elegida. Volvé a solicitarla.')
  return preview
}

function readReceipt(data: unknown, operationId: string) {
  const parsed = receiptSchema.safeParse(data)
  if (!parsed.success || parsed.data.operationId !== operationId) throw new Error('Falta la confirmación del servidor. Consultá el resultado de este envío.')
  return parsed.data
}

export async function applyChange(restaurantId: string, attempt: PriceAttempt) {
  const { data, error } = await supabase.rpc('apply_catalog_price_change', {
    p_restaurant_id: restaurantId, p_operation_id: attempt.operationId,
    p_product_ids: attempt.ids, p_action: attempt.action, p_token: attempt.token,
  }).abortSignal(AbortSignal.timeout(45000))
  if (error) throw requestError(error)
  const receipt = readReceipt(data, attempt.operationId)
  if (receipt.status === 'applied' && receipt.updated + receipt.unchanged !== attempt.ids.length) {
    throw new Error('El recuento recibido está incompleto. Consultá el resultado del envío.')
  }
  return receipt
}

export async function getReceipt(restaurantId: string, operationId: string) {
  const { data, error } = await supabase.rpc('get_catalog_price_change_result', {
    p_restaurant_id: restaurantId, p_operation_id: operationId,
  }).abortSignal(AbortSignal.timeout(45000))
  if (error) throw requestError(error)
  return data === null ? null : readReceipt(data, operationId)
}
