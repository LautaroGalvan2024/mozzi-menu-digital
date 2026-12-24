import type { CartLine, PublicCatalogMeta, PublicProduct } from '../../types/domain'
import type { ListSnapshot, ListSource } from './queries'

export const id = (n: number) => `64000000-0000-4000-8000-${String(n).padStart(12, '0')}`
export const serverNow = '2026-12-24T17:30:00Z'
export const slug = 'tienda-a'

export const product = (n: number, options: Partial<PublicProduct> = {}): PublicProduct => ({
  id: id(n), categoryId: id(500), code: String(n), name: `Producto ${n}`, description: '',
  basePriceCents: 1000, promotionalPriceCents: null, promotionStartsAt: null, promotionEndsAt: null,
  imagePath: null, available: true, featured: false, sortOrder: n, quantityPrices: [], optionGroups: [], ...options,
})

export function cartLine(n: number, quantity = 1): CartLine {
  return {
    key: id(n + 1000), productId: id(n), productName: `Producto ${n}`, productImagePath: null,
    quantity, unitPriceCents: 1000, notes: '', selectedOptions: [], quantityPrices: [],
  }
}

export const item = (n: number, quantity = 1, optionIds: string[] = []): ListSource['items'][number] => ({
  productId: id(n), name: `Producto ${n}`, quantity, optionIds, lineTotalCents: 1000 * quantity,
})

const meta: PublicCatalogMeta = {
  revision: 4, categories: [{ id: id(500), name: 'Almacén', slug: 'almacen', sortOrder: 1, imagePath: null, description: '' }],
  restaurant: {
    id: id(501), name: 'Tienda', tradeName: 'Tienda', slug, description: '', channel: 'store',
    currencyCode: 'ARS', locale: 'es-AR', isOpen: false, acceptsOrders: true, minimumOrderCents: 2000,
    address: '', city: '', whatsappPhone: '', timezone: 'America/Argentina/Buenos_Aires', logoPath: null,
    coverPath: null, primaryColor: '#111111', secondaryColor: '#ffffff', deliveryEnabled: false, pickupEnabled: true,
    defaultPreparationMinutes: 0, nextOpeningAt: null,
  },
  businessHours: [], specialHours: [], paymentMethods: [], deliveryZones: [],
}

export function snapshot(
  items: ListSource['items'] = [item(1, 6)],
  products = [product(1)],
  stockCaps: ListSource['stockCaps'] = [],
): ListSnapshot {
  return {
    meta, products, receivedAt: Date.now(),
    source: {
      catalogRevision: meta.revision, version: 2, reviewValid: true, locale: 'es-AR', currencyCode: 'ARS',
      minimumOrderCents: 2000, serverNow, stockCaps, items,
    },
  }
}
