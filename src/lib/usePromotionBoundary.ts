import { useEffect, useState } from 'react'
import type { PublicProduct } from '../types/domain'

/** Wake a retained view when a scheduled price changes without a catalog write. */
export function usePromotionBoundary(products: readonly Pick<PublicProduct, 'promotionalPriceCents' | 'promotionStartsAt' | 'promotionEndsAt'>[]) {
  const [now, setNow] = useState(Date.now)
  let boundary = Infinity
  for (const product of products) {
    if (product.promotionalPriceCents == null) continue
    for (const value of [product.promotionStartsAt, product.promotionEndsAt]) {
      if (!value) continue
      const at = Date.parse(value)
      if (at > now && at < boundary) boundary = at
    }
  }
  useEffect(() => {
    if (!Number.isFinite(boundary)) return
    const wake = () => setNow(Date.now())
    const timer = setTimeout(wake, Math.min(Math.max(0, boundary - Date.now()), 2_147_483_647))
    const resume = () => { if (document.visibilityState === 'visible') wake() }
    document.addEventListener('visibilitychange', resume)
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', resume) }
  }, [boundary, now])
  return now
}
