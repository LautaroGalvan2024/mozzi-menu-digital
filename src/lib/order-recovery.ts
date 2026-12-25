import { confirmedOrderTotal } from './validation/schemas'
import { z } from 'zod'
import type { GeneratedOrder } from '../types/domain'
import { commerceStorageKey, type CommerceChannel } from './commerce-channel'

const referenceSchema = z.object({
  actionId: z.string().uuid(),
  token: z.string().min(22).max(256).regex(/^[A-Za-z0-9_-]+$/),
  expiresAt: z.string().datetime({ offset: true }),
  estimatedTotalCents: confirmedOrderTotal.optional(),
}).strict()
export type OrderRecoveryReference = z.infer<typeof referenceSchema>
const key = (slug: string, channel: CommerceChannel = 'menu') => commerceStorageKey('order-confirmation', slug, channel)

// A large receipt may exceed the browser's history-state quota after the
// order has already succeeded. Keep it only until the destination mounts.
// A reload still uses the scoped, expiring server capability below.
let handoff: { nonce: string; scope: string; order: GeneratedOrder } | undefined

export function confirmationState(slug: string, channel: CommerceChannel, order: GeneratedOrder) {
  if (order.whatsapp.message.length < 64_000) return order
  const nonce = crypto.randomUUID()
  handoff = { nonce, scope: key(slug, channel), order }
  window.setTimeout(() => releaseConfirmation(nonce), 60_000)
  return nonce
}

export function resolveConfirmation(slug: string, channel: CommerceChannel, state: unknown) {
  return handoff && handoff.nonce === state && handoff.scope === key(slug, channel) ? handoff.order : state
}

export function releaseConfirmation(state: unknown) {
  if (handoff?.nonce === state) handoff = undefined
}

// Store only the temporary read capability and a quoted amount. Personal data,
// order contents and the WhatsApp message never enter persistent browser storage.
export function saveOrderRecovery(slug: string, result: GeneratedOrder, channel: CommerceChannel = 'menu'): boolean {
  if (!result.recoveryToken || !result.recoveryExpiresAt) return false
  const parsed = referenceSchema.safeParse({ actionId: result.order.actionId, token: result.recoveryToken,
    expiresAt: result.recoveryExpiresAt, estimatedTotalCents: result.estimatedTotalCents })
  if (!parsed.success) return false
  try { localStorage.setItem(key(slug, channel), JSON.stringify(parsed.data)); return true } catch { return false }
}

export function readOrderRecovery(slug: string, now = Date.now(), channel: CommerceChannel = 'menu'): OrderRecoveryReference | null {
  try {
    const parsed = referenceSchema.safeParse(JSON.parse(localStorage.getItem(key(slug, channel)) ?? 'null'))
    if (!parsed.success) return null
    if (Date.parse(parsed.data.expiresAt) <= now) { localStorage.removeItem(key(slug, channel)); return null }
    return parsed.data
  } catch { return null }
}

export function forgetOrderRecovery(slug: string, channel: CommerceChannel = 'menu') {
  try { localStorage.removeItem(key(slug, channel)) } catch { /* The server still enforces expiry. */ }
}
