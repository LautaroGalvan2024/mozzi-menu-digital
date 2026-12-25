import { z } from 'zod'

export type OrderProof = { actionId: string; recoveryToken: string }
export const emailSchema = z.email().max(254)
export const customerSchema = z.object({
  id: z.uuid(),
  email: emailSchema,
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
})
export const identitySchema = z.object({ profile: customerSchema })
export const sessionSchema = identitySchema.extend({
  sessionToken: z.string().min(32).max(256),
  expiresAt: z.iso.datetime({ offset: true }),
})
export const proofSchema = z.object({
  customerName: z.string().nullish(),
  claimUntil: z.iso.datetime({ offset: true }),
  claimed: z.boolean(),
})
export const successSchema = z.object({ ok: z.literal(true) })
export type CustomerSession = z.infer<typeof sessionSchema>
export type Customer = CustomerSession['profile']

const messages: Record<string, string> = {
  STORE_SESSION_INVALID: 'Tu sesión venció. Volvé a ingresar para continuar.',
  STORE_ACCOUNT_DISABLED: 'Esta tienda ya no tiene habilitado Mis pedidos.',
  STORE_ACCOUNT_INVALID: 'Revisá los datos e intentá de nuevo.',
  STORE_ORDER_UNAVAILABLE: 'El pedido no está disponible o venció el plazo para guardarlo.',
  STORE_LIST_DISABLED: 'La tienda deshabilitó Mi lista de reposición. Conservamos tu carrito.',
  STORE_LIST_CONFLICT: 'Tu lista cambió en otro equipo. Volvé a cargarla y revisá los cambios.',
  STORE_LIST_UNAVAILABLE: 'Revisá los productos de tu lista. Alguna presentación ya no está disponible.',
  ORDER_AMOUNT_EXCEEDED: 'El importe supera el máximo admitido. Reducí las cantidades antes de guardar.',
  ORDER_CAPACITY_EXCEEDED: 'La tienda actualizó el límite por pedido. Revisá las cantidades antes de guardar.',
  STORE_HABIT_LIMIT: 'Podés guardar hasta 10 pedidos habituales en esta tienda. Editá o eliminá uno para continuar.',
  STORE_HABIT_CONFLICT: 'El habitual cambió. Volvé a abrirlo antes de editar.',
  STORE_HABIT_UNAVAILABLE: 'No se pudo recuperar el habitual.',
  STORE_CODE_INVALID: 'El código es incorrecto o ya venció. Revisalo o pedí uno nuevo.',
  STORE_VERIFICATION_UNAVAILABLE: 'No pudimos verificar tu correo. Intentá más tarde. Podés seguir comprando como invitado.',
  RATE_LIMITED: 'Esperá unos minutos antes de volver a intentar.',
}

export class AccountError extends Error {
  readonly code: string
  constructor(code: string) {
    super(messages[code] ?? 'No pudimos completar la operación. Revisá la conexión y volvé a intentar.')
    this.code = code
  }
}

export async function accountCall<T>(slug: string, input: { action: string; [key: string]: unknown }, schema: z.ZodType<T>, sessionToken?: string): Promise<T> {
  const { supabase } = await import('../../lib/supabase/client')
  const { data, error } = await supabase.functions.invoke('store-account', {
    timeout: input.action === 'send' ? 25_000 : 15_000,
    body: { ...input, slug, ...(sessionToken ? { sessionToken } : {}) },
  })
  if (error) {
    const context: unknown = error.context
    const details: unknown = context instanceof Response ? await context.json().catch(() => null) : null
    const parsed = z.object({ error: z.object({ code: z.string() }) }).safeParse(details)
    throw new AccountError(parsed.success ? parsed.data.error.code : 'NETWORK')
  }
  const parsed = schema.safeParse(data)
  if (!parsed.success) throw new AccountError('INVALID_RESPONSE')
  return parsed.data
}

export function problem(error: unknown) {
  return error instanceof AccountError ? error.message : 'No pudimos completar la operación. Volvé a intentar.'
}
