import { readCheckoutAttempt } from '../../lib/checkout-attempt'
import { commerceStorageKey } from '../../lib/commerce-channel'
import type { CartLine } from '../../types/domain'

export function checkPendingAttempt(slug: string) {
  const attempt = readCheckoutAttempt(slug, 'store')
  if (attempt && attempt.status !== 'rejected') {
    throw new Error('Tenés un pedido pendiente de confirmar. Recuperalo antes de modificar tu carrito.')
  }
}

// Serialize simultaneous confirmations where Web Locks are available. The
// provider also compares persisted lines immediately before every replacement.
export async function commitReviewedCart(
  slug: string,
  before: string,
  lines: CartLine[],
  current: () => { lines: CartLine[]; replaceReviewedLines: (next: CartLine[]) => boolean } | null,
) {
  const commit = () => {
    const cart = current()
    if (!cart || JSON.stringify(cart.lines) !== before) return false
    checkPendingAttempt(slug)
    return lines.length > 0 && cart.replaceReviewedLines(lines)
  }
  return navigator.locks
    ? navigator.locks.request(commerceStorageKey('cart', slug, 'store'), { ifAvailable: true }, lock => lock ? commit() : false)
    : commit()
}
