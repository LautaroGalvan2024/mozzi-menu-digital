import { orderLimitsFor } from '../cart/cartOrderLimits'
import { Bookmark, Check, Minus, Plus } from 'lucide-react'
import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { cartProductName, variantLabel } from '../../lib/catalog-presentation'
import { StoreProductMedia } from './StoreProductMedia'
import { StoreQuantityInput } from './StoreQuantityInput'
export { StoreProductMedia } from './StoreProductMedia'
import { currentProductPrice, formatMoney } from '../../lib/money'
import { tryCalculateQuantityPricing, effectiveQuantityPrices } from '../../lib/quantity-pricing'
import type { CartLine, PublicCatalogGroup, PublicProduct, PublicRestaurant } from '../../types/domain'

const FALLBACK_STORE_TIME = new Date(0)
export const StoreServerTimeContext = createContext<Date>(FALLBACK_STORE_TIME)

export function useStoreServerTime() {
  return useContext(StoreServerTimeContext)
}

function firstPurchasable(variants: PublicProduct[]) {
  return variants.find(variant => variant.available) ?? variants[0]!
}

export function purchasablePrice(group: PublicCatalogGroup, now: Date) {
  const purchasable = group.variants.filter(variant => variant.available)
  const candidates = purchasable.length ? purchasable : group.variants
  return Math.min(...candidates.map(variant => currentProductPrice(variant, now)))
}

export function productBenefit(product: PublicProduct, restaurant: PublicRestaurant, now: Date) {
  const price = currentProductPrice(product, now)
  if (price < product.basePriceCents) {
    const percentage = Math.max(1, Math.round((1 - price / product.basePriceCents) * 100))
    return { label: `${percentage}% menos`, detail: `Antes ${formatMoney(product.basePriceCents, restaurant.currencyCode, restaurant.locale)}`, kind: 'promotion' as const }
  }
  if (product.quantityThreshold && product.quantityThreshold.unitPriceCents < price) {
    return { label: `Desde ${product.quantityThreshold.minimumQuantity} unidades`, detail: `${formatMoney(product.quantityThreshold.unitPriceCents, restaurant.currencyCode, restaurant.locale)} c/u`, kind: 'quantity' as const }
  }
  const pack = effectiveQuantityPrices(price, product.quantityPrices)[0]
  if (pack) return { label: `${pack.quantity} unidades`, detail: formatMoney(pack.totalPriceCents, restaurant.currencyCode, restaurant.locale), kind: 'quantity' as const }
  return null
}

export function StoreProductConfigurator({
  group,
  categoryName,
  restaurant,
  acceptsOrders,
  initialProductId,
  onAdd,
  onSaveToList,
}: {
  group: PublicCatalogGroup
  categoryName?: string | undefined
  restaurant: PublicRestaurant
  acceptsOrders: boolean
  initialProductId?: string | undefined
  onAdd: (line: CartLine) => void
  onSaveToList?: ((line: CartLine) => void) | undefined
}) {
  const now = useStoreServerTime()
  const variants = group.variants
  const initialVariant = variants.find(variant => variant.id === initialProductId && variant.available) ?? firstPurchasable(variants)
  const [selectedId, setSelectedId] = useState(() => initialVariant.id)
  const selected = variants.find(variant => variant.id === selectedId) ?? firstPurchasable(variants)
  const { maxUnits } = orderLimitsFor(restaurant.maxOrderUnits)
  const [quantity, setQuantity] = useState(1)
  const [notes, setNotes] = useState('')
  const [selections, setSelections] = useState<Record<string, string[]>>({})
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setSelectedId(initialVariant.id)
  }, [group.id, initialProductId, initialVariant.id])

  useEffect(() => {
    setSelections(Object.fromEntries(selected.optionGroups.map(group => [group.id, []])))
    setError(null)
    setQuantity(1)
  }, [selected.id, selected.optionGroups])

  const selectedOptions = useMemo(() => selected.optionGroups.flatMap(optionGroup =>
    optionGroup.options
      .filter(option => selections[optionGroup.id]?.includes(option.id))
      .map(option => ({ id: option.id, groupName: optionGroup.name, name: option.name, priceDeltaCents: option.priceDeltaCents })),
  ), [selected.optionGroups, selections])
  const optionUnitCents = selectedOptions.reduce((total, option) => total + option.priceDeltaCents, 0)
  const unitPriceCents = currentProductPrice(selected, now)
  const pricing = tryCalculateQuantityPricing({
    quantity,
    unitPriceCents,
    quantityPrices: selected.quantityPrices,
    quantityThreshold: selected.quantityThreshold ?? null,
    optionUnitCents,
  })
  const benefit = productBenefit(selected, restaurant, now)
  const money = (amount: number) => formatMoney(amount, restaurant.currencyCode, restaurant.locale)

  function variantsForAxisValue(axis: string, value: string) {
    const axes = group.family?.axes ?? []
    const axisIndex = axes.indexOf(axis)
    const lockedAxes = axisIndex > 0 ? axes.slice(0, axisIndex) : []
    return variants.filter(variant =>
      variant.variantAttributes?.[axis] === value &&
      lockedAxes.every(locked => variant.variantAttributes?.[locked] === selected.variantAttributes?.[locked]),
    )
  }

  function chooseAxis(axis: string, value: string) {
    const candidates = variantsForAxisValue(axis, value)
    const otherAxes = group.family?.axes.filter(candidate => candidate !== axis) ?? []
    const exact = candidates.find(variant => otherAxes.every(candidate =>
      !selected.variantAttributes?.[candidate] || variant.variantAttributes?.[candidate] === selected.variantAttributes?.[candidate],
    ))
    const next = (exact?.available ? exact : candidates.find(variant => variant.available))
    if (next) setSelectedId(next.id)
  }

  function toggleOption(groupId: string, optionId: string, maxSelect: number) {
    const values = selections[groupId] ?? []
    if (values.includes(optionId)) {
      setSelections(current => ({ ...current, [groupId]: values.filter(id => id !== optionId) }))
      setError(null)
      return
    }
    if (maxSelect === 1) {
      setSelections(current => ({ ...current, [groupId]: [optionId] }))
      setError(null)
      return
    }
    if (values.length >= maxSelect) {
      setError('Quitá una opción antes de agregar otra en este grupo.')
      return
    }
    setSelections(current => ({ ...current, [groupId]: [...values, optionId] }))
    setError(null)
  }

  function submit(destination: 'cart' | 'list') {
    if (!pricing) { setError('El importe es demasiado alto. Reducí la cantidad.'); return }
    const saving = destination === 'list'
    const send = saving ? onSaveToList : onAdd
    if (!send || (!saving && (!selected.available || !acceptsOrders))) return
    if (saving && selectedOptions.length > 30) {
      setError('El producto admite hasta 30 opciones seleccionadas.')
      return
    }
    for (const optionGroup of selected.optionGroups) {
      const count = selections[optionGroup.id]?.length ?? 0
      const minimum = saving && optionGroup.required ? Math.max(1, optionGroup.minSelect) : optionGroup.minSelect
      if (count < minimum || count > optionGroup.maxSelect) {
        setError(`${optionGroup.name}: elegí entre ${minimum} y ${optionGroup.maxSelect}.`)
        return
      }
    }
    send({
      key: crypto.randomUUID(),
      productId: selected.id,
      productName: cartProductName(selected),
      productImagePath: selected.imagePath ?? group.family?.imagePath ?? null,
      quantity,
      notes: saving ? '' : notes.trim(),
      unitPriceCents,
      quantityPrices: selected.quantityPrices,
      quantityThreshold: selected.quantityThreshold ?? null,
      selectedOptions,
    })
    setError(null)
  }

  return <div className="store-product-detail">
    <div className="store-detail-image"><StoreProductMedia product={selected} familyImagePath={group.family?.imagePath ?? null} detail /></div>
    <div className="store-detail-content">
      <p className="store-eyebrow">{categoryName ?? 'Producto'}</p>
      <h1 id="store-product-title">{group.family?.name ?? selected.name}</h1>
      <div className="store-detail-statuses">
        <span className={`store-availability ${selected.available ? '' : 'is-unavailable'}`}>{selected.available ? <Check aria-hidden /> : null}{selected.available ? 'Disponible' : 'Agotado'}</span>
        {!acceptsOrders ? <span className="store-order-status is-paused"><span aria-hidden />Pedidos pausados</span> : null}
      </div>
      <div className="store-detail-pricing">
        <div><p className="store-detail-price">{money(unitPriceCents)}</p><p className="store-price-caption">{benefit?.kind === 'promotion' ? 'Oferta por unidad' : 'Precio por unidad'}</p></div>
        {benefit ? <div className={`store-benefit is-${benefit.kind}`}><strong>{benefit.label}</strong><span>{benefit.detail}</span></div> : null}
      </div>
      {(group.family?.description ?? selected.description) ? <p className="store-detail-description">{group.family?.description ?? selected.description}</p> : null}

      {group.family?.axes.map(axis => {
        const values = [...new Set(variants.map(variant => variant.variantAttributes?.[axis]).filter((value): value is string => Boolean(value)))]
        return <fieldset className="store-choice-group" key={axis}>
          <legend>{axis}<span>{selected.variantAttributes?.[axis]}</span></legend>
          <div className="store-choice-list">{values.map(value => {
            const candidates = variantsForAxisValue(axis, value)
            const available = candidates.some(variant => variant.available)
            const active = selected.variantAttributes?.[axis] === value
            return <button key={value} type="button" aria-pressed={active} className="store-choice" disabled={!available} onClick={() => chooseAxis(axis, value)}>{value}{!available ? <small>Agotado</small> : null}</button>
          })}</div>
        </fieldset>
      })}

      {group.family && !group.family.axes.length ? <label className="store-variant-select"><span>Elegí una variante</span><select value={selected.id} onChange={event => setSelectedId(event.target.value)}>{variants.map(variant => <option key={variant.id} value={variant.id}>{variantLabel(variant) || variant.name}{!variant.available ? ' · Agotado' : ''}</option>)}</select></label> : null}

      {selected.optionGroups.map(optionGroup => <fieldset className="store-option-group" key={optionGroup.id}>
        <legend>{optionGroup.name}<span>{optionGroup.required ? 'Obligatorio' : 'Opcional'} · {optionGroup.maxSelect === 1 ? 'Elegí una opción' : `Hasta ${optionGroup.maxSelect}`}</span></legend>
        <div>{optionGroup.options.map(option => <label key={option.id}>
          <span><input type={optionGroup.maxSelect === 1 ? 'radio' : 'checkbox'} name={optionGroup.id} checked={selections[optionGroup.id]?.includes(option.id) ?? false} onChange={() => toggleOption(optionGroup.id, option.id, optionGroup.maxSelect)} />{option.name}</span>
          {option.priceDeltaCents ? <small>+ {money(option.priceDeltaCents)}</small> : null}
        </label>)}</div>
      </fieldset>)}

      <details className="store-notes-disclosure">
        <summary>Agregar una aclaración <span>Opcional</span></summary>
        <label className="store-notes"><span className="sr-only">¿Querés aclarar algo?</span><textarea rows={2} maxLength={300} value={notes} onChange={event => setNotes(event.target.value)} placeholder="Información para el comercio" /></label>
      </details>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <div className="store-detail-purchase">
        <div className="store-quantity" aria-label="Cantidad">
          <button type="button" onClick={() => setQuantity(value => Math.max(1, value - 1))} aria-label="Restar uno"><Minus aria-hidden /></button>
          <StoreQuantityInput max={maxUnits} label={`Cantidad de ${selected.name}`} quantity={quantity} onQuantityChange={setQuantity} />
          <button type="button" disabled={quantity >= maxUnits} onClick={() => setQuantity(value => value + 1)} aria-label="Sumar uno"><Plus aria-hidden /></button>
        </div>
        <button type="button" className="store-add-primary" disabled={!pricing || !selected.available || !acceptsOrders} onClick={() => submit('cart')}><span>Agregar al carrito</span><strong>{pricing ? money(pricing.totalCents) : 'Importe excesivo'}</strong></button>
      </div>
      {onSaveToList && <button type="button" className="store-save-list" onClick={() => submit('list')}>
        <Bookmark size={17} aria-hidden />Guardar en mi lista
      </button>}
      {!acceptsOrders ? <p className="store-purchase-help">El comercio tiene los pedidos pausados. Podés seguir explorando el catálogo.</p> : !selected.available ? <p className="store-purchase-help">Esta combinación no está disponible por el momento.</p> : null}
    </div>
  </div>
}
