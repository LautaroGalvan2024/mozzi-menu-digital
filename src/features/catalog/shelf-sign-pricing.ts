import { currentProductPrice } from '../../lib/money'
import { effectiveQuantityPrices } from '../../lib/quantity-pricing'
import type { QuantityPrice, QuantityThreshold } from '../../types/domain'

export type ShelfSignProduct = {
  id: string
  name: string
  code: string
  imagePath: string | null
  basePriceCents: number
  promotionalPriceCents: number | null
  promotionStartsAt: string | null
  promotionEndsAt: string | null
  quantityPrices: QuantityPrice[]
  quantityThreshold: QuantityThreshold | null
}

type ProductPricing = Omit<ShelfSignProduct, 'id' | 'name' | 'code' | 'imagePath'>

export function shelfSignPrices(product: ProductPricing, now: Date) {
  const currentUnitPriceCents = currentProductPrice(product, now)
  const quantityThreshold = product.quantityThreshold
  return {
    normalPriceCents: product.basePriceCents,
    currentUnitPriceCents,
    threshold: quantityThreshold && quantityThreshold.unitPriceCents < currentUnitPriceCents ? quantityThreshold : null,
    bundles: quantityThreshold ? [] : effectiveQuantityPrices(currentUnitPriceCents, product.quantityPrices),
  }
}

export function hasShelfSignOffer(product: ProductPricing, now: Date) {
  const prices = shelfSignPrices(product, now)
  return prices.currentUnitPriceCents < prices.normalPriceCents || prices.threshold !== null || prices.bundles.length > 0
}
