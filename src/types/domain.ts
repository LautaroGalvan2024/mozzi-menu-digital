export type MembershipRole = 'restaurant_admin' | 'order_manager'
export type MembershipStatus = 'invited' | 'active' | 'suspended'
export type OrderStatus =
  | 'generated'
  | 'whatsapp_opened'
  | 'accepted'
  | 'completed'
  | 'cancelled'
  | 'expired'

export interface Profile {
  id: string
  fullName: string
  email: string
  active: boolean
}

export interface Membership {
  id: string
  restaurantId: string
  restaurantName: string
  restaurantSlug: string
  restaurantStatus: 'draft' | 'active' | 'suspended'
  role: MembershipRole
  status: MembershipStatus
}

export interface PublicOption {
  id: string
  name: string
  priceDeltaCents: number
  sortOrder: number
}

export interface PublicOptionGroup {
  id: string
  name: string
  required: boolean
  minSelect: number
  maxSelect: number
  sortOrder: number
  options: PublicOption[]
}

export interface QuantityPrice {
  quantity: number
  totalPriceCents: number
}

export interface QuantityThreshold {
  minimumQuantity: number
  unitPriceCents: number
}

export interface PublicProduct {
  family?: { id: string; name: string; description: string; imagePath: string | null; axes: string[] } | null | undefined
  variantAttributes?: Record<string, string> | undefined
  id: string
  categoryId: string
  code: string
  name: string
  description: string
  basePriceCents: number
  promotionalPriceCents: number | null
  promotionStartsAt: string | null
  promotionEndsAt: string | null
  imagePath: string | null
  available: boolean
  featured: boolean
  sortOrder: number
  quantityPrices: QuantityPrice[]
  quantityThreshold?: QuantityThreshold | null
  optionGroups: PublicOptionGroup[]
}

export interface PublicCategory {
  id: string
  name: string
  slug: string
  description: string
  imagePath: string | null
  sortOrder: number
  products: PublicProduct[]
}

export interface BusinessHour {
  id: string
  dayOfWeek: number
  slotIndex: number
  opensAt: string
  closesAt: string
  spansNextDay: boolean
}

export interface SpecialHour {
  id: string
  date: string
  isClosed: boolean
  slotIndex: number
  opensAt: string | null
  closesAt: string | null
  spansNextDay: boolean
  reason: string | null
}

export interface PublicPaymentMethod {
  provider?: 'mercadopago' | null | undefined
  id: string
  code: string
  name: string
  description: string
  adjustmentType: 'none' | 'discount' | 'surcharge'
  adjustmentScope: 'subtotal' | 'shipping' | 'total'
  adjustmentBps: number
  adjustmentFixedCents: number
  transferAlias: string | null
  accountHolder: string | null
  bankName: string | null
  instructions: string | null
  sortOrder: number
}

export interface PublicDeliveryZone {
  id: string
  name: string
  description: string
  deliveryFeeCents: number
  minimumOrderCents: number
  freeShippingFromCents: number | null
  sortOrder: number
}

export interface PublicRestaurant {
  channel?: 'menu' | 'store' | undefined
  acceptsOrders?: boolean | undefined
  storeCheckoutWhatsappEnabled?: boolean | undefined
  maxOrderUnits?: number | null | undefined
  storeCheckoutOnlineEnabled?: boolean | undefined
  id: string
  name: string
  tradeName: string
  slug: string
  description: string
  whatsappPhone: string
  address: string
  city: string
  timezone: string
  currencyCode: string
  locale: string
  logoPath: string | null
  coverPath: string | null
  primaryColor: string
  secondaryColor: string
  deliveryEnabled: boolean
  pickupEnabled: boolean
  minimumOrderCents: number
  defaultPreparationMinutes: number
  isOpen: boolean
  nextOpeningAt: string | null
}

export interface PublicMenu {
  restaurant: PublicRestaurant
  categories: PublicCategory[]
  businessHours: BusinessHour[]
  specialHours: SpecialHour[]
  paymentMethods: PublicPaymentMethod[]
  deliveryZones: PublicDeliveryZone[]
}

export interface CatalogRevision {
  revision: number
  updatedAt: string
}

export interface PublicCatalogMeta {
  revision: number
  restaurant: PublicRestaurant
  categories: Array<Omit<PublicCategory, 'products'>>
  businessHours: BusinessHour[]
  specialHours: SpecialHour[]
  paymentMethods: PublicPaymentMethod[]
  deliveryZones: PublicDeliveryZone[]
}

export interface PublicCatalogGroup {
  id: string
  categoryId: string
  family: NonNullable<PublicProduct['family']> | null
  variants: PublicProduct[]
}

export interface PublicCatalogPage {
  revision: number
  items: PublicCatalogGroup[]
  nextCursor: string | null
}

export type PublicStoreCatalogSection = 'all' | 'featured' | 'offers'

export type PublicStoreCatalogCursor = Record<string, unknown>

export interface PublicStoreCatalogPage {
  revision: number
  items: PublicCatalogGroup[]
  nextCursor: PublicStoreCatalogCursor | null
  serverNow: string
  validUntil: string | null
  categoryIcons?: Record<string, string>
  /** Local request start used to expire temporal prices without allowing
   * later infinite-query pages to extend the first page's validity window. */
  clientAnchorAt?: number
}

export interface CartLine {
  key: string
  productId: string
  productName: string
  productImagePath: string | null
  quantity: number
  notes: string
  unitPriceCents: number
  quantityPrices: QuantityPrice[]
  quantityThreshold?: QuantityThreshold | null
  selectedOptions: Array<{
    id: string
    groupName: string
    name: string
    priceDeltaCents: number
  }>
}

export interface GeneratedOrder {
  recoveryToken?: string | undefined
  recoveryExpiresAt?: string | undefined
  estimatedTotalCents?: number | string | undefined
  order: {
    actionId: string
    displayNumber: string
    status: OrderStatus
    totalCents: number | string
    currencyCode: string
    createdAt: string
    sellerName?: string | undefined
    estimatedDeliveryDate?: string | undefined
  }
  whatsapp: {
    phone: string
    message: string
    summary?: string | undefined
    url: string
  }
  clientEventToken: string | null
  sellerContactUnavailable?: boolean | undefined
  clientEventExpiresAt?: string | undefined
  idempotentReplay: boolean
}

export interface AdminOrder {
  id: string
  restaurant_id: string
  action_id: string
  display_number: string
  status: OrderStatus
  customer_name: string
  customer_phone: string
  fulfillment_type: 'delivery' | 'pickup'
  delivery_address: string | null
  delivery_city: string | null
  delivery_neighborhood: string | null
  customer_notes: string | null
  payment_method_name_snapshot: string
  subtotal_cents: number | string
  discount_cents: number | string
  surcharge_cents: number | string
  delivery_fee_cents: number | string
  total_cents: number | string
  currency_code: string
  whatsapp_opened_at: string | null
  accepted_by: string | null
  accepted_at: string | null
  completed_at: string | null
  cancelled_at: string | null
  cancel_reason: string | null
  created_at: string
  updated_at: string
}

export interface OrderItemSnapshot {
  family_name_snapshot?: string | null
  variant_attributes_snapshot?: Record<string, string>
  id: string
  order_id: string
  product_name_snapshot: string
  product_code_snapshot: string
  quantity: number
  unit_price_cents: number | string
  base_subtotal_cents: number | string
  pricing_mode_snapshot: 'unit' | 'quantity'
  pricing_breakdown_snapshot: {
    quantityPricingType?: 'threshold'
    minimumQuantity?: number
    appliedUnitPriceCents?: number | string
    mode: 'unit' | 'quantity'
    unitPriceCents: number | string
    baseSubtotalCents: number | string
    components: Array<{
      quantity: number
      count: number
      totalPriceCents: number | string
      subtotalCents: number | string
    }>
  }
  options_total_unit_cents: number | string
  line_total_cents: number | string
  notes: string | null
}

export interface OrderEvent {
  id: string
  order_id: string
  event_type: string
  from_status: OrderStatus | null
  to_status: OrderStatus | null
  actor_type: 'customer' | 'authenticated_user' | 'system'
  actor_user_id: string | null
  created_at: string
}
