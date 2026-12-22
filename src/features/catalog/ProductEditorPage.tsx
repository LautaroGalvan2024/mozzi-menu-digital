import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ImagePlus, Plus, Save, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { Link, Navigate, useBlocker, useNavigate, useParams } from 'react-router'
import { z } from 'zod'
import { AdminConfirmDialog } from '../../components/AdminConfirmDialog'
import { localDateTime, dateTimeInZone } from '../campaigns/campaigns'
import { useAuth } from '../auth/AuthProvider'
import { useRestaurant } from '../restaurants/useRestaurant'
import { ErrorPanel, LoadingScreen } from '../../components/Feedback'
import { PageHeader } from '../../components/PageHeader'
import { SectionNavigation } from '../../components/SectionNavigation'
import './catalog-admin.css'
import { processImage } from '../../lib/images/processImage'
import { responsiveAssetUrls } from '../../lib/images/responsive'
import { cleanupRestaurantImage } from '../../lib/images/cleanup'
import { uploadRestaurantImage } from '../../lib/images/upload'
import { parsePriceCents } from '../../lib/money'
import { invalidateCatalogQueries } from '../../lib/catalog-cache'
import { queryKeys } from '../../lib/queryKeys'
import { supabase } from '../../lib/supabase/client'
import { useRestaurantScope } from '../restaurants/RestaurantScope'
import { clearProductAttempt, clearProductSave, persistProductSave, recoverProductDraft, recoverProductSave, saveProductAttempt, type ProductSaveAttempt, type ProductDraft } from './product-draft'
import { catalogStockError, catalogStockSchema, isDefinitiveCatalogError, parseStockQuantity } from './catalog-stock'
import { ShelfSignDownloadButton } from './ShelfSignControls'

type GroupDraft = ProductDraft['groups'][number]
type OptionDraft = GroupDraft['options'][number]
type QuantityPriceDraft = ProductDraft['quantityPrices'][number]
const categorySchema = z.array(z.object({ id: z.string().uuid(), name: z.string() }))
const productSchema = z.object({
  id: z.string().uuid(),
  category_id: z.string().uuid(),
  edit_revision: z.number().int().nonnegative().safe(),
  code: z.string(),
  name: z.string(),
  description: z.string(),
  base_price_cents: z.union([z.number(), z.string()]),
  promotional_price_cents: z.union([z.number(), z.string()]).nullable(),
  promotion_starts_at: z.string().nullable(),
  promotion_ends_at: z.string().nullable(),
  image_path: z.string().nullable(),
  active: z.boolean(),
  available: z.boolean(),
  featured: z.boolean(),
  sort_order: z.number().int(),
  family_id: z.string().nullable().optional(),
  quantity_threshold_minimum: z.number().nullable().default(null),
  quantity_threshold_unit_price_cents: z.union([z.number(), z.string()]).nullable().default(null),
})
const groupSchema = z.array(
  z.object({
    id: z.string().uuid(),
    name: z.string(),
    required: z.boolean(),
    min_select: z.number().int(),
    max_select: z.number().int(),
    sort_order: z.number().int(),
    active: z.boolean(),
  }),
)
const optionSchema = z.array(
  z.object({
    id: z.string().uuid(),
    option_group_id: z.string().uuid(),
    name: z.string(),
    price_delta_cents: z.union([z.number(), z.string()]),
    sort_order: z.number().int(),
    active: z.boolean(),
  }),
)
const quantityPriceSchema = z.array(
  z.object({
    id: z.string().uuid(),
    quantity: z.number().int().min(2).max(20),
    total_price_cents: z.union([z.number(), z.string()]),
  }),
)
const receiptSchema = z.object({
  id: z.string().uuid(), operationId: z.string().uuid(), code: z.string().min(1), editRevision: z.number().int().nonnegative().safe(),
  prices: z.object({
    basePriceCents: z.number().int().nonnegative().safe(), promotionalPriceCents: z.number().int().nonnegative().safe().nullable(),
    promotionStartsAt: z.string().nullable(), promotionEndsAt: z.string().nullable(),
  }),
})
const legacyReceiptSchema = z.object({ legacy: z.literal(true), operationId: z.string().uuid(), id: z.string().uuid(), code: z.string().min(1) })
const productSections = [
  { id: 'basics', label: 'Datos principales' },
  { id: 'pricing', label: 'Promociones y precios especiales' },
  { id: 'extras', label: 'Extras y adicionales' },
  { id: 'organization', label: 'Código y organización' },
] as const

type ProductSection = typeof productSections[number]['id']
type ProductErrorLocation = { section: ProductSection; field?: string }

export function ProductEditorPage() {
  const { productId } = useParams()
  const scope = useRestaurantScope()
  const actorId = useAuth().user?.id
  return actorId ? <ProductEditor key={JSON.stringify([scope.selected?.id, productId, actorId])} actorId={actorId} /> : <LoadingScreen />
}

function ProductEditor({ actorId }: { actorId: string }) {
  const { productId } = useParams()
  const isNew = productId === undefined || productId === 'nuevo'
  const validId = isNew || z.string().uuid().safeParse(productId).success
  const scope = useRestaurantScope()
  const restaurant = useRestaurant(scope.selected?.id)
  const timeZone = restaurant.data?.timezone
  const client = useQueryClient()
  const navigate = useNavigate()
  const [draft, setDraft] = useState<ProductDraft | null>(null)
  const [imageFile, setImageFile] = useState<File | null>(null)
  const [saving, setSaving] = useState(false)
  const saveInFlight = useRef(false)
  const alive = useRef(false)
  const confirmed = useRef(false)
  const [baseline, setBaseline] = useState<ProductDraft | null>(null)
  const [conflict, setConflict] = useState(false)
  const [reviewFields, setReviewFields] = useState<Array<{ label: string; ours: string; theirs: string }>>([])
  const [checking, setChecking] = useState(false)
  const [statusMessage, setStatusMessage] = useState('')
  const dirty = Boolean(imageFile) || Boolean(draft && baseline && JSON.stringify(draft) !== JSON.stringify(baseline))
  const blocker = useBlocker(() => !confirmed.current && (dirty || saveInFlight.current))
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])
  useEffect(() => {
    if (!dirty && !saving) return
    const warn = (event: BeforeUnloadEvent) => {
      if (confirmed.current) return
      event.preventDefault()
      event.returnValue = ''
    }
    const confirmScopeChange = (event: Event) => {
      if (confirmed.current) return
      if (saveInFlight.current || !window.confirm('¿Cambiar de comercio y salir de esta edición? Se perderán los cambios que todavía no guardaste.')) event.preventDefault()
    }
    window.addEventListener('mozzi:before-restaurant-change', confirmScopeChange)
    window.addEventListener('beforeunload', warn)
    return () => {
      window.removeEventListener('beforeunload', warn)
      window.removeEventListener('mozzi:before-restaurant-change', confirmScopeChange)
    }
  }, [dirty, saving])
  const [section, setSection] = useState<ProductSection>('basics')
  const [error, setError] = useState<string | null>(null)
  const [errorLocation, setErrorLocation] = useState<ProductErrorLocation | null>(null)
  const errorMessage = useRef<HTMLParagraphElement>(null)

  useEffect(() => {
    if (!error) return
    const field = errorLocation?.field ? document.getElementById(errorLocation.field) : null
    if (field && !field.matches(':disabled')) field.focus()
    else errorMessage.current?.focus()
  }, [error, errorLocation])

  function showEditorError(message: string | null, location?: ProductErrorLocation) {
    setError(message)
    setErrorLocation(location ?? null)
    if (location) setSection(location.section)
  }
  const [pendingSave, setPendingSave] = useState<ProductSaveAttempt | null>(null)
  const stock = useQuery({
    queryKey: ['catalog-stock', scope.selected?.id, isNew ? 'new' : productId],
    enabled: Boolean(scope.selected && validId),
    queryFn: async () => {
      const result = await supabase.rpc('get_catalog_stock', { p_restaurant_id: scope.selected!.id, p_product_ids: isNew ? [] : [productId!] })
      if (result.error) throw new Error('No se pudo cargar el stock del producto. Reintentá antes de guardar.')
      return catalogStockSchema.parse(result.data)
    },
  })
  const categories = useQuery({
    queryKey: queryKeys.categoryOptions(scope.selected?.id),
    enabled: Boolean(scope.selected),
    queryFn: async () => {
      const { data, error: loadError } = await supabase
        .from('categories')
        .select('id,name')
        .eq('restaurant_id', scope.selected?.id ?? '')
        .is('deleted_at', null)
        .eq('active', true)
        .order('sort_order')
      if (loadError) throw new Error('No se pudieron cargar las categorías.')
      return categorySchema.parse(data)
    },
  })
  const product = useQuery({
    queryKey: queryKeys.productEditor(scope.selected?.id, productId),
    enabled: Boolean(scope.selected && !isNew && validId),
    // An editor draft must never be rehydrated from a previous visit. The draft is
    // intentionally initialized only once, so retaining this query after unmount
    // could show an older snapshot while a background refetch is still running.
    gcTime: 0,
    queryFn: async () => {
      // Read the revision before the children. Any later change invalidates this draft.
      const p = await supabase
        .from('products')
        .select('*')
        .eq('id', productId ?? '')
        .eq('restaurant_id', scope.selected?.id ?? '')
        .single()
      if (p.error) throw new Error('No se pudo cargar el producto.')
      if (p.data?.deleted_at) throw new Error('Este producto fue dado de baja. Los cambios no se pueden aplicar.')
      const [g, q] = await Promise.all([
        supabase
          .from('product_option_groups')
          .select('*')
          .eq('product_id', productId ?? '')
          .eq('restaurant_id', scope.selected?.id ?? '')
          .eq('active', true)
          .order('sort_order'),
        supabase
          .from('product_quantity_prices')
          .select('id,quantity,total_price_cents')
          .eq('product_id', productId ?? '')
          .eq('restaurant_id', scope.selected?.id ?? '')
          .eq('active', true)
          .order('quantity'),
      ])
      if (g.error || q.error) throw new Error('No se pudo cargar el producto.')
      const parsedProduct = productSchema.parse(p.data),
        groups = groupSchema.parse(g.data),
        quantityPrices = quantityPriceSchema.parse(q.data)
      if (groups.length === 0) return { product: parsedProduct, groups, options: [], quantityPrices }
      const o = await supabase
        .from('product_options')
        .select('*')
        .eq('restaurant_id', scope.selected?.id ?? '')
        .in(
          'option_group_id',
          groups.map((group) => group.id),
        )
        .eq('active', true)
        .order('sort_order')
      if (o.error) throw new Error('No se pudo cargar el producto.')
      return {
        product: parsedProduct,
        groups,
        options: optionSchema.parse(o.data),
        quantityPrices,
      }
    },
  })
  function readDraft(snapshot: NonNullable<typeof product.data>, balances: NonNullable<typeof stock.data>, timeZone: string): ProductDraft {
    const p = snapshot.product
    return {
      id: p.id, editRevision: p.edit_revision, displayTimeZone: timeZone,
      originalPromotionStartsAt: p.promotion_starts_at, originalPromotionEndsAt: p.promotion_ends_at,
      categoryId: p.category_id,
      code: p.code,
      name: p.name,
      description: p.description,
      basePrice: (Number(p.base_price_cents) / 100).toString(),
      promotionalPrice: p.promotional_price_cents === null ? '' : (Number(p.promotional_price_cents) / 100).toString(),
      promotionStartsAt: localDateTime(p.promotion_starts_at, timeZone),
      promotionEndsAt: localDateTime(p.promotion_ends_at, timeZone),
      imagePath: p.image_path,
      active: p.active,
      available: p.available,
      featured: p.featured,
      sortOrder: p.sort_order,
      stockQuantity: balances.items.find(item => item.productId === p.id)?.onHand ?? '',
      stockBaseline: balances.items.find(item => item.productId === p.id) ?? null,
      quantityPricingMode: p.quantity_threshold_minimum === null ? 'bundles' : 'threshold',
      quantityThresholdMinimum: p.quantity_threshold_minimum ?? 3,
      quantityThresholdPrice: p.quantity_threshold_unit_price_cents === null ? '' : (Number(p.quantity_threshold_unit_price_cents) / 100).toString(),
      quantityPrices: snapshot.quantityPrices.map((rule) => ({
        id: rule.id,
        quantity: rule.quantity,
        totalPrice: (Number(rule.total_price_cents) / 100).toString(),
      })),
      groups: snapshot.groups.map((g) => ({
        id: g.id,
        name: g.name,
        required: g.required,
        minSelect: g.min_select,
        maxSelect: g.max_select,
        sortOrder: g.sort_order,
        active: g.active,
        options: snapshot.options.filter((o) => o.option_group_id === g.id)
          .map((o) => ({
            id: o.id,
            name: o.name,
            price: (Number(o.price_delta_cents) / 100).toString(),
            sortOrder: o.sort_order,
            active: o.active,
          })),
      })),
    }
  }
  useEffect(() => {
    if (draft || !scope.selected) return
    const recovered = recoverProductSave(scope.selected.id, isNew ? undefined : productId, actorId)
    if (recovered) {
      setDraft(recovered.draft)
      setBaseline(recovered.baseline ?? null)
      setPendingSave(recovered)
      return
    }
    if (!stock.data || !timeZone) return
    if (isNew && categories.data?.[0]) {
      const initial = recoverProductDraft(scope.selected.id) ?? {
        id: crypto.randomUUID(), editRevision: null, displayTimeZone: timeZone, originalPromotionStartsAt: null, originalPromotionEndsAt: null,
        categoryId: categories.data[0].id,
        code: '',
        name: '',
        description: '',
        basePrice: '0',
        promotionalPrice: '',
        promotionStartsAt: '',
        promotionEndsAt: '',
        imagePath: null,
        active: true,
        available: true,
        featured: false,
        sortOrder: 0,
        stockQuantity: '',
        stockBaseline: null,
        quantityPrices: [],
        quantityPricingMode: 'bundles' as const,
        quantityThresholdMinimum: 3,
        quantityThresholdPrice: '',
        groups: [],
      }
      setDraft(initial)
      setBaseline(initial)
    } else if (product.data) {
      const initial = readDraft(product.data, stock.data, timeZone)
      setDraft(initial)
      setBaseline(initial)
    }
  }, [categories.data, draft, isNew, product.data, scope.selected, stock.data, timeZone, productId, actorId])
  const originalGroupIds = useMemo(() => new Set(baseline?.groups.map(g => g.id) ?? []), [baseline])
  const originalOptionIds = useMemo(() => new Set(baseline?.groups.flatMap(g => g.options.map(o => o.id)) ?? []), [baseline])
  const imagePreview = useMemo(() => imageFile ? { src: URL.createObjectURL(imageFile) } : responsiveAssetUrls(draft?.imagePath ?? null), [draft?.imagePath, imageFile])
  useEffect(
    () => () => {
      if (imagePreview.src?.startsWith('blob:')) URL.revokeObjectURL(imagePreview.src)
    },
    [imagePreview],
  )
  if (!validId) return <Navigate to="/admin/catalogo/productos" replace />
  if (!pendingSave && (restaurant.isLoading || categories.isLoading || stock.isLoading || (!isNew && product.isLoading))) return <LoadingScreen />
  if (!draft && !pendingSave && (restaurant.error || categories.error || product.error)) return <ErrorPanel>{restaurant.error?.message ?? categories.error?.message ?? product.error?.message}</ErrorPanel>
  if (!draft && !pendingSave && stock.error) return <ErrorPanel>{stock.error.message}<button type="button" className="button-secondary mt-3" onClick={() => void stock.refetch()}>Reintentar carga</button></ErrorPanel>
  if (!pendingSave && !categories.data?.length)
    return (
      <ErrorPanel title="Primero creá una categoría">
        Necesitás al menos una categoría activa antes de crear productos.
        <div className="mt-4">
          <Link className="button-primary" to="/admin/catalogo/categorias">
            Crear categoría
          </Link>
        </div>
      </ErrorPanel>
    )
  if (!draft) return <LoadingScreen />
  function patch<K extends keyof ProductDraft>(key: K, value: ProductDraft[K]) {
    if (pendingSave || saving) return
    setDraft((d) => (d ? { ...d, [key]: value } : d))
  }
  function removePromotion() {
    if (pendingSave || saving) return
    setDraft(value => value ? { ...value, promotionalPrice: '', promotionStartsAt: '', promotionEndsAt: '' } : value)
  }
  function patchGroup(id: string, values: Partial<GroupDraft>) {
    patch(
      'groups',
      draft!.groups.map((g) => (g.id === id ? { ...g, ...values } : g)),
    )
  }
  function patchOption(groupId: string, id: string, values: Partial<OptionDraft>) {
    patch(
      'groups',
      draft!.groups.map((g) =>
        g.id === groupId
          ? {
              ...g,
              options: g.options.map((o) => (o.id === id ? { ...o, ...values } : o)),
            }
          : g,
      ),
    )
  }
  function patchQuantityPrice(id: string, values: Partial<QuantityPriceDraft>) {
    patch(
      'quantityPrices',
      draft!.quantityPrices.map((rule) => (rule.id === id ? { ...rule, ...values } : rule)),
    )
  }
  function addQuantityPrice() {
    const used = new Set(draft!.quantityPrices.map((rule) => rule.quantity))
    const quantity = Array.from({ length: 19 }, (_, index) => index + 2).find((value) => !used.has(value))
    if (quantity) patch('quantityPrices', [...draft!.quantityPrices, { id: crypto.randomUUID(), quantity, totalPrice: '0' }])
  }
  function removeQuantityPrice(id: string) {
    patch(
      'quantityPrices',
      draft!.quantityPrices.filter((rule) => rule.id !== id),
    )
  }
  function addGroup() {
    patch('groups', [
      ...draft!.groups,
      {
        id: crypto.randomUUID(),
        name: '',
        required: false,
        minSelect: 0,
        maxSelect: 1,
        sortOrder: draft!.groups.length,
        active: true,
        options: [],
      },
    ])
  }
  function removeGroup(id: string) {
    patch(
      'groups',
      draft!.groups.filter((g) => g.id !== id),
    )
  }
  function addOption(groupId: string) {
    patch(
      'groups',
      draft!.groups.map((g) =>
        g.id === groupId
          ? {
              ...g,
              options: [
                ...g.options,
                {
                  id: crypto.randomUUID(),
                  name: '',
                  price: '0',
                  sortOrder: g.options.length,
                  active: true,
                },
              ],
            }
          : g,
      ),
    )
  }
  async function save(checkOnly = false) {
    if (!scope.selected || saveInFlight.current || conflict) return
    const restaurantId = scope.selected.id
    const currentDraft = pendingSave?.draft ?? draft!
    const maxCents = 1_000_000_000_000
    const base = parsePriceCents(currentDraft.basePrice) ?? Number.NaN
    const promo = currentDraft.promotionalPrice.trim() === '' ? null : parsePriceCents(currentDraft.promotionalPrice) ?? Number.NaN
    function promotionInstant(value: string, original: string | null) {
      if (promo === null || !value) return null
      const zone = currentDraft.displayTimeZone ?? timeZone
      if (!zone) throw new Error('Esperá a que cargue la zona horaria del comercio.')
      if (original && localDateTime(original, zone) === value) return original
      return dateTimeInZone(value, zone)
    }
    let startsAt: string | null = null
    let endsAt: string | null = null
    if (!pendingSave) {
      try {
        startsAt = promotionInstant(currentDraft.promotionStartsAt, currentDraft.originalPromotionStartsAt)
        endsAt = promotionInstant(currentDraft.promotionEndsAt, currentDraft.originalPromotionEndsAt)
      } catch (failure) {
        showEditorError(failure instanceof Error ? failure.message : 'Revisá la vigencia.', { section: 'pricing' })
        return
      }
    }
    const moneyIsValid = (value: number) => Number.isSafeInteger(value) && value >= 0 && value <= maxCents
    setSaving(true)
    setChecking(checkOnly)
    setStatusMessage('')
    showEditorError(null)
    let stockChange: ProductSaveAttempt['request']['p_stock'] = null
    if (!pendingSave) {
      try {
        const onHand = currentDraft.stockQuantity.trim() === currentDraft.stockBaseline?.onHand ? null : parseStockQuantity(currentDraft.stockQuantity)
        if (onHand !== null && onHand !== currentDraft.stockBaseline?.onHand) {
          if (stock.data?.policy.cutoverId) throw new Error(catalogStockError({ message: 'INVENTORY_CUTOVER' }))
          if (stock.data?.policy.mode === 'paused') throw new Error(catalogStockError({ message: 'INVENTORY_PAUSED' }))
          if (BigInt(onHand) < BigInt(currentDraft.stockBaseline?.reserved ?? '0')) throw new Error(catalogStockError({ message: 'INSUFFICIENT_STOCK' }))
          stockChange = { onHand, expectedVersion: currentDraft.stockBaseline?.version ?? null }
        }
      } catch (failure) {
        showEditorError(failure instanceof Error ? failure.message : 'Revisá la cantidad de stock.', { section: 'basics', field: 'product-stock' })
        setSaving(false)
        return
      }
    }
    const validation: { invalid: boolean; location: ProductErrorLocation }[] = [
      { invalid: !currentDraft.name.trim() || currentDraft.name.trim().length > 160, location: { section: 'basics', field: 'product-name' } },
      { invalid: currentDraft.code.trim().length > 80 || /[\p{Cc}]/u.test(currentDraft.code), location: { section: 'organization', field: 'product-code' } },
      { invalid: currentDraft.description.length > 2000, location: { section: 'basics', field: 'product-description' } },
      { invalid: !moneyIsValid(base), location: { section: 'basics', field: 'product-price' } },
      { invalid: promo !== null && (!moneyIsValid(promo) || promo > base), location: { section: 'pricing', field: 'product-promotion-price' } },
      { invalid: !Number.isInteger(currentDraft.sortOrder) || Math.abs(currentDraft.sortOrder) > 100000, location: { section: 'organization', field: 'product-order' } },
      { invalid: startsAt !== null && !Number.isFinite(Date.parse(startsAt)), location: { section: 'pricing', field: 'product-promotion-start' } },
      { invalid: (endsAt !== null && !Number.isFinite(Date.parse(endsAt))) || Boolean(startsAt && endsAt && Date.parse(endsAt) <= Date.parse(startsAt)), location: { section: 'pricing', field: 'product-promotion-end' } },
    ]
    const invalidEntry = validation.find(entry => entry.invalid)
    if (invalidEntry) {
      showEditorError('Revisá el nombre, los precios y la vigencia. Los importes admiten hasta dos decimales. El código es opcional; si lo informás, debe tener hasta 80 caracteres sin saltos de línea.', invalidEntry.location)
      setSaving(false)
      return
    }
    const groups = currentDraft.groups.map((group) => ({
      ...group,
      options: group.options.map((option) => ({
        ...option,
        priceDeltaCents: parsePriceCents(option.price) ?? Number.NaN,
      })),
    }))
    const quantityPrices = currentDraft.quantityPrices.map((rule) => ({
      quantity: rule.quantity,
      totalPriceCents: parsePriceCents(rule.totalPrice) ?? Number.NaN,
    }))
    const quantityValues = new Set(quantityPrices.map((rule) => rule.quantity))
    const quantityThreshold = currentDraft.quantityPricingMode === 'threshold' ? { minimumQuantity: currentDraft.quantityThresholdMinimum, unitPriceCents: parsePriceCents(currentDraft.quantityThresholdPrice) ?? Number.NaN } : null
    if (quantityThreshold && (!Number.isInteger(quantityThreshold.minimumQuantity) || quantityThreshold.minimumQuantity < 2 || quantityThreshold.minimumQuantity > 100 || !moneyIsValid(quantityThreshold.unitPriceCents))) {
      showEditorError('Revisá el precio por cantidad: el mínimo debe estar entre 2 y 100 y el precio unitario debe ser válido.', { section: 'pricing', field: 'product-quantity-mode' })
      setSaving(false)
      return
    }
    if (currentDraft.quantityPricingMode === 'bundles' && (quantityValues.size !== quantityPrices.length || quantityPrices.some((rule) => !Number.isInteger(rule.quantity) || rule.quantity < 2 || rule.quantity > 20 || !moneyIsValid(rule.totalPriceCents)))) {
      showEditorError('Revisá los precios por cantidad: cada cantidad entre 2 y 20 debe aparecer una sola vez y tener un precio válido.', { section: 'pricing', field: 'product-quantity-mode' })
      setSaving(false)
      return
    }
    for (const group of groups) {
      const activeOptionCount = group.options.filter((option) => option.active).length
      if (!group.name.trim() || group.name.trim().length > 120 || !Number.isInteger(group.minSelect) || !Number.isInteger(group.maxSelect) || group.minSelect < 0 || group.minSelect > activeOptionCount || group.maxSelect < Math.max(1, group.minSelect) || group.maxSelect > 20 || (group.required && group.minSelect < 1) || !Number.isInteger(group.sortOrder) || Math.abs(group.sortOrder) > 100000 || group.options.some((option) => !option.name.trim() || option.name.trim().length > 120 || !moneyIsValid(option.priceDeltaCents) || !Number.isInteger(option.sortOrder) || Math.abs(option.sortOrder) > 100000)) {
        showEditorError('Revisá nombres, precios y límites de las opciones. El máximo debe estar entre 1 y 20, y el mínimo no puede superar las opciones activas.', { section: 'extras', field: 'product-extra-' + group.id })
        setSaving(false)
        return
      }
    }
    const currentGroupIds = new Set(currentDraft.groups.map((group) => group.id))
    const currentOptionIds = new Set(currentDraft.groups.flatMap((group) => group.options.map((option) => option.id)))
    const removedGroups = [...originalGroupIds].filter((id) => !currentGroupIds.has(id))
    const removedOptions = [...originalOptionIds].filter((id) => !currentOptionIds.has(id))
    const previousPath = pendingSave?.previousImagePath ?? baseline?.imagePath ?? null
    let nextPath = currentDraft.imagePath
    let uploadedPath: string | null = null
    let catalogSaved = false
    const cleanupAsset = async (path: string) => {
      return await cleanupRestaurantImage(restaurantId, path) !== 'pending'
    }
    try {
      saveInFlight.current = true
      if (isNew) saveProductAttempt(restaurantId, currentDraft)
      if (imageFile && !pendingSave) {
        const processed = await processImage(imageFile)
        uploadedPath = await uploadRestaurantImage({
          restaurantId,
          kind: 'products',
          entityId: currentDraft.id,
          image: processed,
        })
        nextPath = uploadedPath
        setDraft((value) => value ? { ...value, imagePath: nextPath } : value)
        setImageFile(null)
        if (isNew) saveProductAttempt(restaurantId, { ...currentDraft, imagePath: nextPath })
      }
      const attempt: ProductSaveAttempt = pendingSave ?? {
        draft: { ...currentDraft, imagePath: nextPath }, previousImagePath: previousPath,
        actorId, ...(baseline ? { baseline } : {}),
        request: {
        p_restaurant_id: restaurantId,
        p_operation_id: crypto.randomUUID(),
        p_stock: stockChange,
        p_product: {
          id: currentDraft.id,
          expectedRevision: currentDraft.editRevision,
          categoryId: currentDraft.categoryId,
          code: currentDraft.code.trim(),
          name: currentDraft.name.trim(),
          description: currentDraft.description.trim(),
          basePriceCents: base,
          promotionalPriceCents: promo,
          promotionStartsAt: startsAt,
          promotionEndsAt: endsAt,
          imagePath: nextPath,
          active: currentDraft.active,
          available: currentDraft.available,
          featured: currentDraft.featured,
          sortOrder: currentDraft.sortOrder,
          ...(currentDraft.quantityPricingMode === 'bundles' ? { quantityPrices } : {}),
          quantityThreshold,
        },
        p_groups: groups.map((group) => ({
          id: group.id,
          name: group.name.trim(),
          required: group.required,
          minSelect: group.minSelect,
          maxSelect: group.maxSelect,
          sortOrder: group.sortOrder,
          active: group.active,
          options: group.options.map((option) => ({
            id: option.id,
            name: option.name.trim(),
            priceDeltaCents: option.priceDeltaCents,
            sortOrder: option.sortOrder,
            active: option.active,
          })),
        })),
        p_removed_group_ids: removedGroups,
        p_removed_option_ids: removedOptions,
        },
      }
      if (!pendingSave) {
        persistProductSave(restaurantId, isNew ? undefined : productId, attempt)
        setPendingSave(attempt)
      }
      const request = checkOnly
        ? supabase.rpc('get_product_save_result', { p_restaurant_id: restaurantId, p_operation_id: attempt.request.p_operation_id })
        : supabase.rpc('save_product_catalog_with_stock', attempt.request)
      const { data: saved, error: saveError } = await request.abortSignal(AbortSignal.timeout(30_000))
      if (!alive.current) return
      if (checkOnly && !saveError && saved === null) {
        setStatusMessage('Todavía no figura un guardado confirmado. Podés volver a consultar o reintentar el mismo envío.')
        return
      }
      if (saveError) {
        if (!checkOnly && isDefinitiveCatalogError(saveError)) {
          if (['PRODUCT_VERSION_CONFLICT', 'PRODUCT_REVISION_REQUIRED'].includes(saveError.message)) setConflict(true)
          clearProductSave(restaurantId, isNew ? undefined : productId, attempt.request.p_operation_id)
          setPendingSave(null)
          if (['INVENTORY_VERSION_CONFLICT', 'INSUFFICIENT_STOCK', 'INVENTORY_PAUSED', 'INVENTORY_CUTOVER'].includes(saveError.message)) {
            const refreshed = await stock.refetch()
            setDraft(value => value ? { ...value, stockQuantity: '', stockBaseline: refreshed.data?.items.find(item => item.productId === currentDraft.id) ?? value.stockBaseline } : value)
          }
        }
        showEditorError(catalogStockError(saveError))
        return
      }
      const receipt = receiptSchema.safeParse(saved)
      const legacy = legacyReceiptSchema.safeParse(saved)
      const savedCode = receipt.success && receipt.data.id === currentDraft.id && receipt.data.operationId === attempt.request.p_operation_id ? receipt.data.code
        : legacy.success && legacy.data.id === currentDraft.id && legacy.data.operationId === attempt.request.p_operation_id ? legacy.data.code : null
      if (!savedCode) {
        showEditorError('El servidor no devolvió la confirmación del producto. Consultá el resultado antes de volver a enviarlo.')
        return
      }
      catalogSaved = true
      confirmed.current = true
      clearProductSave(restaurantId, isNew ? undefined : productId, attempt.request.p_operation_id)
      setPendingSave(null)
      if (isNew) clearProductAttempt(restaurantId)
      await invalidateCatalogQueries(client, restaurantId)
      let cleanupPending = false
      if (previousPath && previousPath !== nextPath) cleanupPending = !await cleanupAsset(previousPath).catch(() => false)
      if (alive.current) navigate('/admin/catalogo/productos', { state: {
        restaurantId, savedCode, savedBasePriceCents: receipt.success ? receipt.data.prices.basePriceCents : null, cleanupPending,
      } })
    } catch (failure) {
      showEditorError(catalogSaved ? 'El producto y su stock quedaron guardados, pero no se pudo completar la actualización de la pantalla.' : catalogStockError(failure))
    } finally {
      saveInFlight.current = false
      setSaving(false)
      setChecking(false)
    }
  }
  async function reviewConflict() {
    if (!draft || !timeZone || saveInFlight.current) return
    saveInFlight.current = true
    setSaving(true)
    try {
      const [freshProduct, freshStock] = await Promise.all([product.refetch(), stock.refetch()])
      if (freshProduct.error || !freshProduct.data || freshStock.error || !freshStock.data) throw new Error()
      const current = readDraft(freshProduct.data, freshStock.data, timeZone)
      const merged = { ...current }
      const labels = {
        name: 'Nombre', code: 'Código', description: 'Descripción', categoryId: 'Categoría', imagePath: 'Foto',
        basePrice: 'Precio base', promotionalPrice: 'Precio promocional', promotionStartsAt: 'Inicio de la oferta', promotionEndsAt: 'Fin de la oferta',
        stockQuantity: 'Stock', quantityPricingMode: 'Modalidad por cantidad', quantityThresholdMinimum: 'Cantidad mínima',
        quantityThresholdPrice: 'Precio desde el mínimo', quantityPrices: 'Precios por cantidad', groups: 'Grupos y adicionales',
        active: 'Visible', available: 'Disponible', featured: 'Destacado', sortOrder: 'Orden',
      } as const
      function describe(key: keyof typeof labels, value: ProductDraft) {
        if (key === 'groups') return value.groups.map(g => g.name + ' (' + g.options.map(o => o.name + ': ' + o.price).join(', ') + ')').join(' · ') || 'Sin adicionales'
        if (key === 'quantityPrices') return value.quantityPrices.map(rule => rule.quantity + ' por ' + rule.totalPrice).join(' · ') || 'Sin combos'
        if (key === 'categoryId') return categories.data?.find(category => category.id === value.categoryId)?.name ?? value.categoryId
        if (key === 'imagePath') return value.imagePath ? 'Con foto' : 'Sin foto'
        const entry = value[key]
        return typeof entry === 'boolean' ? (entry ? 'Sí' : 'No') : String(entry || (entry === 0 ? '0' : 'Sin valor'))
      }
      const overlaps: typeof reviewFields = []
      function restoreEdit<K extends keyof typeof labels>(key: K) {
        const oldValue = baseline && JSON.stringify(baseline[key])
        const newValue = JSON.stringify(current[key])
        const ourValue = JSON.stringify(draft![key])
        if (ourValue === newValue || ourValue === oldValue) return
        if (baseline && newValue === oldValue) merged[key] = draft![key]
        else overlaps.push({ label: labels[key], ours: describe(key, draft!), theirs: describe(key, current) })
      }
      for (const key of Object.keys(labels) as Array<keyof typeof labels>) restoreEdit(key)
      setBaseline(current)
      setDraft(merged)
      setReviewFields(overlaps)
      setConflict(false)
      showEditorError(null)
      setStatusMessage('Versión vigente cargada. Revisá los valores antes de guardar.')
    } catch {
      showEditorError('No pudimos leer la versión vigente. Tu edición sigue en pantalla. Volvé a consultar.')
    } finally {
      setSaving(false)
      saveInFlight.current = false
    }
  }
  async function archive() {
    if (!scope.selected || !window.confirm('¿Ocultar este producto? El historial de pedidos no se elimina.')) return
    setError(null)
    if (saveInFlight.current || draft?.editRevision == null) return
    saveInFlight.current = true
    setSaving(true)
    try {
      const { data, error: archiveError } = await supabase.from('products').update({ deleted_at: new Date().toISOString(), active: false })
        .eq('id', draft.id).eq('restaurant_id', scope.selected.id).eq('edit_revision', draft.editRevision).is('deleted_at', null).select('id').maybeSingle()
      if (archiveError) throw archiveError
      if (data?.id !== draft.id) {
        setConflict(true)
        setError('El producto cambió o ya fue dado de baja. Revisá la versión vigente.')
        return
      }
      confirmed.current = true
      await invalidateCatalogQueries(client, scope.selected.id)
      if (alive.current) navigate('/admin/catalogo/productos')
    } catch {
      setError('No se pudo confirmar la baja. Consultá el listado antes de volver a intentar.')
    } finally {
      saveInFlight.current = false
      setSaving(false)
    }
  }
  function invalidField(id: string, hint?: string) {
    const invalid = errorLocation?.field === id
    const description = [hint, invalid ? 'product-editor-error' : null].filter(Boolean).join(' ')
    return { 'aria-invalid': invalid || undefined, 'aria-describedby': description || undefined }
  }
  return (
    <>
      {blocker.state === 'blocked' && !saving ? <AdminConfirmDialog title="¿Salir de la edición?" description={pendingSave ? 'Podés volver a este producto para consultar el guardado pendiente.' : 'Vas a perder los cambios que todavía no guardaste.'} confirmLabel="Salir" onCancel={blocker.reset} onConfirm={blocker.proceed} /> : null}
      <PageHeader
        eyebrow="Catálogo"
        title={isNew ? 'Nuevo producto' : 'Editar producto'}
        {...(!isNew && draft.name ? { description: draft.name } : {})}
        actions={<>
          {!isNew && productId && restaurant.data && product.data
            ? <ShelfSignDownloadButton key={productId} productId={productId} restaurant={restaurant.data} />
            : null}
          <Link className="button-secondary" to="/admin/catalogo/productos"><ArrowLeft className="h-4 w-4" />Volver</Link>
        </>}
      />
      <div className="catalog-editor">
        <SectionNavigation
          label="Secciones del producto"
          panelPrefix="product-section"
          sections={productSections}
          selected={section}
          onSelect={setSection}
          {...(errorLocation ? { invalidSections: new Set([errorLocation.section]) } : {})}
        />
        {pendingSave ? <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900" role="status">Hay un guardado pendiente de confirmación. Consultá si quedó registrado antes de volver a enviarlo. <button className="button-secondary ml-2" disabled={saving} type="button" onClick={() => void save(true)}>Consultar resultado</button></p> : null}
        {statusMessage ? <p className="text-sm" role="status">{statusMessage}</p> : null}
        {conflict ? <button type="button" className="button-secondary justify-self-start" disabled={saving} onClick={() => void reviewConflict()}>Revisar versión vigente</button> : null}
        {reviewFields.length ? <div className="form-card text-sm"><p>Estos campos cambiaron en ambas ediciones. Dejamos el valor vigente. Si querés cambiarlo, volvé a ingresarlo antes de guardar.</p><ul className="mt-2 list-disc pl-5">{reviewFields.map(field => <li key={field.label}><strong>{field.label}</strong> · Vigente: {field.theirs} · Tu edición: {field.ours}</li>)}</ul></div> : null}
        {error ? <p id="product-editor-error" className="form-error" role="alert" ref={errorMessage} tabIndex={-1}>{error}</p> : null}
        <fieldset disabled={saving || Boolean(pendingSave)} className="catalog-editor-fields">
          <div id="product-section-basics" hidden={section !== 'basics'} className="catalog-editor-basics">
            <section className="form-card">
              <h2 className="form-card-title mb-4">Datos principales</h2>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="field">
                  <span>Nombre</span>
                  <input id="product-name" {...invalidField('product-name')} maxLength={160} value={draft.name} onChange={event => patch('name', event.target.value)} placeholder="Nombre del producto" />
                </label>
                <label className="field">
                  <span>Categoría</span>
                  <select disabled={Boolean(product.data?.product.family_id)} value={draft.categoryId} onChange={event => patch('categoryId', event.target.value)}>
                    {categories.data?.map(category => <option value={category.id} key={category.id}>{category.name}</option>)}
                  </select>
                  {product.data?.product.family_id ? <p className="text-xs font-normal text-stone-500">La categoría se cambia desde la ficha de variantes en Productos.</p> : null}
                </label>
                <label className="field">
                  <span>Precio base</span>
                  <input id="product-price" {...invalidField('product-price')} type="text" inputMode="decimal" value={draft.basePrice} onChange={event => patch('basePrice', event.target.value)} />
                </label>
                <label className="field sm:col-span-2">
                  <span>Descripción</span>
                  <textarea id="product-description" {...invalidField('product-description')} rows={2} maxLength={2000} value={draft.description} onChange={event => patch('description', event.target.value)} placeholder="Una descripción breve para tus clientes (opcional)" />
                </label>
              </div>
              <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 border-t border-stone-100 pt-3">
                <label className="check-field"><input type="checkbox" checked={draft.active} onChange={event => patch('active', event.target.checked)} />Visible en el catálogo</label>
                <label className="check-field"><input type="checkbox" checked={draft.available} onChange={event => patch('available', event.target.checked)} />Disponible para pedir</label>
              </div>
            </section>
            <div className="catalog-editor-side">
              <section className="form-card">
                <h2 className="form-card-title mb-3">Inventario</h2>
                <div className="field">
                  <label htmlFor="product-stock">Stock (unidades)</label>
                  <input
                    id="product-stock"
                    type="text"
                    inputMode="numeric"
                    {...invalidField('product-stock', 'product-stock-help product-stock-current')}
                    value={draft.stockQuantity}
                    disabled={stock.data?.policy.mode === 'paused' || Boolean(stock.data?.policy.cutoverId)}
                    onChange={event => patch('stockQuantity', event.target.value)}
                    placeholder={isNew ? 'Ej.: 20' : 'Sin modificar'}
                  />
                  <p id="product-stock-help" className="text-xs font-normal text-stone-500">Cantidad total, incluidas las reservas. Si la dejás vacía, se conserva la cantidad actual. Si todavía no cargaste stock, se aceptan pedidos sin control ni descuento automático. Con control activo, 0 indica agotado.</p>
                  <p id="product-stock-current" className="text-xs font-normal text-stone-500">{draft.stockBaseline?.initialized ? `Stock actual: ${draft.stockBaseline.onHand} · Reservado: ${draft.stockBaseline.reserved} · Disponible: ${draft.stockBaseline.available}` : 'Todavía no se cargó stock para este producto.'}</p>
                  {stock.data?.policy.cutoverId ? <p className="text-xs font-normal text-amber-800">Hay una actualización de inventario en curso. Podés guardar los otros datos del producto.</p> : stock.data?.policy.mode === 'paused' ? <p className="text-xs font-normal text-amber-800">El stock está pausado. Podés guardar los otros datos del producto.</p> : stock.data?.policy.mode === 'never_enabled' ? <p className="text-xs font-normal text-stone-500">Podés cargar las cantidades ahora y activar el control desde Stock.</p> : null}
                </div>
              </section>
              <section className="form-card catalog-editor-photo">
                <h2 className="form-card-title mb-3">Foto</h2>
                <div className="flex flex-wrap items-center gap-3">
                  {imagePreview.src ? (
                    <img className="h-20 w-20 rounded-xl object-cover" src={imagePreview.src} srcSet={imagePreview.srcSet} sizes="80px" decoding="async" alt="Previsualización del producto" />
                  ) : (
                    <div className="grid h-20 w-20 place-items-center rounded-xl bg-stone-100">
                      <ImagePlus className="h-6 w-6 text-stone-400" aria-hidden />
                    </div>
                  )}
                  <div className="flex min-w-0 flex-wrap gap-2">
                    <label className="button-secondary cursor-pointer">
                      <ImagePlus className="h-4 w-4" aria-hidden />
                      Elegir o tomar foto
                      <input className="sr-only" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={(event: ChangeEvent<HTMLInputElement>) => setImageFile(event.target.files?.[0] ?? null)} />
                    </label>
                    {imagePreview.src ? (
                      <button
                        className="button-quiet"
                        type="button"
                        onClick={() => {
                          setImageFile(null)
                          patch('imagePath', null)
                        }}
                      >
                        <Trash2 className="h-4 w-4" aria-hidden />
                        Quitar imagen
                      </button>
                    ) : null}
                  </div>
                </div>
              </section>
            </div>
          </div>
          <section id="product-section-pricing" hidden={section !== 'pricing'} className="form-card">
            <h2 className="form-card-title mb-4">Precios especiales</h2>
            <div className="space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <p className="max-w-xl text-sm text-stone-500">{draft.promotionalPrice.trim() === '' ? 'Sin promoción: se usa el precio base.' : 'Dejá el precio promocional vacío o quitá la promoción para volver al precio base.'}</p>
                {draft.promotionalPrice !== '' || draft.promotionStartsAt || draft.promotionEndsAt ? <button type="button" className="button-secondary" onClick={removePromotion}><Trash2 className="h-4 w-4" />Quitar promoción</button> : null}
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                <label className="field"><span>Precio promocional</span><input id="product-promotion-price" {...invalidField('product-promotion-price')} type="text" inputMode="decimal" value={draft.promotionalPrice} onChange={e => patch('promotionalPrice', e.target.value)} placeholder="Sin promoción" /></label>
                <label className="field"><span>Promoción desde</span><input id="product-promotion-start" {...invalidField('product-promotion-start')} type="datetime-local" value={draft.promotionStartsAt} onChange={e => patch('promotionStartsAt', e.target.value)} /></label>
                <label className="field"><span>Promoción hasta</span><input id="product-promotion-end" {...invalidField('product-promotion-end')} type="datetime-local" value={draft.promotionEndsAt} onChange={e => patch('promotionEndsAt', e.target.value)} /></label>
              </div>
              <p className="text-xs text-stone-600">La vigencia usa la hora del comercio ({draft.displayTimeZone ?? timeZone}). La oferta empieza a la hora indicada y deja de aplicarse al llegar la hora de fin.</p>
              {draft.promotionalPrice.trim() !== '' && parsePriceCents(draft.promotionalPrice) === 0 ? <p className="text-sm text-amber-800" role="status">Con un precio promocional de 0, el producto se ofrece sin cargo. Para usar el precio base, quitá la promoción.</p> : null}
              <div className="border-t border-stone-100 pt-5">
          <label className="field mb-5"><span>Modalidad por cantidad</span><select id="product-quantity-mode" className="catalog-quantity-mode" {...invalidField('product-quantity-mode')} value={draft.quantityPricingMode} onChange={event => patch('quantityPricingMode', event.target.value as 'bundles' | 'threshold')}><option value="bundles">Combos por precio total</option><option value="threshold">Precio unitario desde una cantidad mínima</option></select></label>
          {draft.quantityPricingMode === 'threshold' ? <div className="space-y-4">
            <p className="text-sm text-stone-500">Al alcanzar el mínimo, este precio se aplica a todas las unidades de la misma configuración. Al bajar del mínimo, vuelve el precio regular vigente. Se conserva cualquier oferta vigente que sea más barata.</p>
            <div className="grid gap-4 sm:grid-cols-2"><label className="field"><span>Cantidad mínima</span><input type="number" min="2" max="100" value={draft.quantityThresholdMinimum} onChange={event => patch('quantityThresholdMinimum', Number(event.target.value))} /></label><label className="field"><span>Precio unitario desde el mínimo</span><input type="text" inputMode="decimal" value={draft.quantityThresholdPrice} onChange={event => patch('quantityThresholdPrice', event.target.value)} /></label></div>
            <p className="text-xs text-stone-500">Los combos guardados se conservan y volverán a aplicarse si elegís esa modalidad.</p>
          </div> : <>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="font-semibold">Precios por cantidad</h3>
              <p className="text-sm text-stone-500">Ofrecé un precio total especial al comprar varias unidades.</p>
            </div>
            <button className="button-secondary" disabled={draft.quantityPrices.length >= 19} onClick={addQuantityPrice} type="button">
              <Plus className="h-4 w-4" />
              Agregar precio
            </button>
          </div>
          {draft.quantityPrices.length === 0 ? (
            <p className="mt-5 rounded-xl bg-stone-50 p-4 text-sm text-stone-500">No hay precios especiales por cantidad.</p>
          ) : (
            <div className="mt-5 space-y-3">
              {draft.quantityPrices.map((rule) => (
                <div className="grid items-end gap-3 rounded-2xl border border-stone-200 p-4 sm:grid-cols-[140px_1fr_auto]" key={rule.id}>
                  <label className="field">
                    <span>Cantidad</span>
                    <input
                      aria-label={`Cantidad del precio especial ${rule.quantity}`}
                      type="number"
                      min="2"
                      max="20"
                      value={rule.quantity}
                      onChange={(event) =>
                        patchQuantityPrice(rule.id, {
                          quantity: Number(event.target.value),
                        })
                      }
                    />
                  </label>
                  <label className="field">
                    <span>Precio total</span>
                    <input
                      aria-label={`Precio total para ${rule.quantity} unidades`}
                      type="text"
                      inputMode="decimal"
                      value={rule.totalPrice}
                      onChange={(event) =>
                        patchQuantityPrice(rule.id, {
                          totalPrice: event.target.value,
                        })
                      }
                    />
                  </label>
                  <button className="icon-button text-red-700" type="button" onClick={() => removeQuantityPrice(rule.id)} aria-label={`Quitar precio para ${rule.quantity} unidades`}>
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
          </>}
</div>
            </div>
          </section>
          <section id="product-section-extras" hidden={section !== 'extras'} className="form-card">
            <h2 className="form-card-title mb-4">Opciones de compra</h2>
            <div>
          <div className="flex justify-between">
            <div>
              <p className="text-sm text-stone-500">Opciones que el cliente puede agregar al producto, como ingredientes o acompañamientos.</p>
            </div>
            <button className="button-secondary" onClick={addGroup}>
              <Plus className="h-4 w-4" />
              Grupo
            </button>
          </div>
          <div className="mt-5 space-y-5">
            {draft.groups.map((group) => (
              <article key={group.id} className="rounded-2xl border border-stone-200 p-4">
                <div className="grid items-end gap-3 md:grid-cols-[1fr_100px_100px_auto_auto]">
                  <label className="field">
                    <span>Nombre del grupo</span>
                    <input id={'product-extra-' + group.id} {...invalidField('product-extra-' + group.id)} maxLength={120} value={group.name} onChange={(e) => patchGroup(group.id, { name: e.target.value })} />
                  </label>
                  <label className="field">
                    <span>Mínimo</span>
                    <input
                      type="number"
                      min="0"
                      max="20"
                      value={group.minSelect}
                      onChange={(e) =>
                        patchGroup(group.id, {
                          minSelect: Number(e.target.value),
                        })
                      }
                    />
                  </label>
                  <label className="field">
                    <span>Máximo</span>
                    <input
                      type="number"
                      min="1"
                      max="20"
                      value={group.maxSelect}
                      onChange={(e) =>
                        patchGroup(group.id, {
                          maxSelect: Number(e.target.value),
                        })
                      }
                    />
                  </label>
                  <label className="check-field min-h-11">
                    <input
                      type="checkbox"
                      checked={group.required}
                      onChange={(e) =>
                        patchGroup(group.id, {
                          required: e.target.checked,
                          minSelect: e.target.checked ? Math.max(1, group.minSelect) : 0,
                        })
                      }
                    />
                    Obligatorio
                  </label>
                  <button className="icon-button text-red-700" onClick={() => removeGroup(group.id)} aria-label="Quitar grupo">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                <div className="mt-4 space-y-2">
                  {group.options.map((option) => (
                    <div className="grid items-end gap-2 rounded-xl bg-stone-50 p-3 sm:grid-cols-[1fr_150px_auto]" key={option.id}>
                      <label className="field">
                        <span>Opción</span>
                        <input
                          maxLength={120}
                          value={option.name}
                          onChange={(e) =>
                            patchOption(group.id, option.id, {
                              name: e.target.value,
                            })
                          }
                        />
                      </label>
                      <label className="field">
                        <span>Adicional</span>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={option.price}
                          onChange={(e) =>
                            patchOption(group.id, option.id, {
                              price: e.target.value,
                            })
                          }
                        />
                      </label>
                      <button
                        className="icon-button text-red-700"
                        aria-label={option.name ? `Quitar opción ${option.name}` : 'Quitar opción'}
                        onClick={() =>
                          patchGroup(group.id, {
                            options: group.options.filter((o) => o.id !== option.id),
                          })
                        }
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                  <button className="button-quiet" onClick={() => addOption(group.id)}>
                    <Plus className="h-4 w-4" />
                    Agregar opción
                  </button>
                </div>
              </article>
            ))}
          </div>
</div>
          </section>
          <section id="product-section-organization" hidden={section !== 'organization'} className="form-card">
            <h2 className="form-card-title mb-4">Identificación y orden</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="field"><label htmlFor="product-code">Código / SKU (opcional)</label><input id="product-code" {...invalidField('product-code', 'product-code-help')} maxLength={80} value={draft.code} onChange={e => patch('code', e.target.value)} /><p id="product-code-help" className="text-xs font-normal text-stone-500">{isNew ? 'Si lo dejás vacío, lo generamos automáticamente' : 'Vacío conserva el código actual.'}</p></div>
              <label className="field"><span>Orden</span><input id="product-order" {...invalidField('product-order')} type="number" min="0" value={draft.sortOrder} onChange={e => patch('sortOrder', Number(e.target.value))} /></label>
              <label className="check-field sm:col-span-2"><input type="checkbox" checked={draft.featured} onChange={e => patch('featured', e.target.checked)} />Destacado</label>
            </div>
          </section>
        </fieldset>
        <div className="catalog-editor-actions">
          {!isNew ? <button className="button-quiet text-stone-500" disabled={saving || Boolean(pendingSave)} onClick={() => void archive()}><Trash2 className="h-4 w-4" />Dar de baja</button> : <span />}
          {dirty && !pendingSave && !saving ? <span className="text-sm text-stone-600">Cambios sin guardar</span> : null}
          <button className="button-primary" disabled={saving || conflict} onClick={() => void save()}><Save className="h-4 w-4" />{checking ? 'Consultando…' : saving ? 'Guardando…' : pendingSave ? 'Reintentar guardado' : 'Guardar producto'}</button>
        </div>
      </div>
    </>
  )
}
