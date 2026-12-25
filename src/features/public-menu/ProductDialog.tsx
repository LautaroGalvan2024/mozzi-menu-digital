import { Bookmark, Minus, Package, Plus, Utensils, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { formatMoney, currentProductPrice } from '../../lib/money'
import { tryCalculateQuantityPricing, effectiveQuantityPrices } from '../../lib/quantity-pricing'
import { responsiveAssetUrls } from '../../lib/images/responsive'
import type { CartLine, PublicProduct, PublicRestaurant } from '../../types/domain'
import { cartProductName, variantLabel } from '../../lib/catalog-presentation'
import { StoreQuantityInput } from '../store/StoreQuantityInput'

type ProductDialogProps = {
  product: PublicProduct
  variants?: PublicProduct[]
  restaurant: PublicRestaurant
  now?: Date
  onClose: () => void
  onAdd: (line: CartLine) => void
  maxQuantity?: number | undefined
  initialLine?: CartLine
  forHabitual?: boolean
  forList?: boolean
  onSaveToList?: ((line: CartLine) => void) | undefined
}
type ProductDraft = { quantity: number; notes: string; setQuantity: Dispatch<SetStateAction<number>>; setNotes: Dispatch<SetStateAction<string>> }

export function ProductDialog(props: ProductDialogProps) {
  const variants = props.variants ?? [props.product]
  const [selectedId, setSelectedId] = useState(props.initialLine?.productId ?? props.product.id)
  const [quantity, setQuantity] = useState(props.initialLine?.quantity ?? 1)
  const [notes, setNotes] = useState(props.initialLine?.notes ?? '')
  const selected = variants.find(product => product.id === selectedId) ?? props.product
  return <ProductConfiguration key={selected.id} {...props} product={selected} variants={variants} onVariantChange={setSelectedId} quantity={quantity} setQuantity={setQuantity} notes={notes} setNotes={setNotes} />
}

function ProductConfiguration({ product, variants, onVariantChange, restaurant, now, onClose, onAdd, initialLine, maxQuantity, quantity, setQuantity, notes, setNotes, forHabitual, forList, onSaveToList }: ProductDialogProps & ProductDraft & { variants: PublicProduct[]; onVariantChange: (id: string) => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const planning = forHabitual || forList
  const maximum = maxQuantity ?? (planning || initialLine || product.quantityThreshold ? 100 : 20)
  const [selections, setSelections] = useState<Record<string, string[]>>(() => Object.fromEntries(product.optionGroups.map(group => [group.id, group.options.filter(option => initialLine?.selectedOptions.some(selected => selected.id === option.id)).map(option => option.id)])))
  const [removedOptions, setRemovedOptions] = useState<Set<string>>(new Set())
  const knownOptionIds = new Set(product.optionGroups.flatMap(group => group.options.map(option => option.id)))
  const unavailableSelections = initialLine?.selectedOptions.filter(option => !knownOptionIds.has(option.id) && !removedOptions.has(option.id)) ?? []
  const [error, setError] = useState<string | null>(null)
  const basePrice = currentProductPrice(product, now)
  const advertisedQuantityPrices = product.quantityThreshold ? [] : effectiveQuantityPrices(basePrice, product.quantityPrices)
  const advertisedThreshold = product.quantityThreshold && product.quantityThreshold.unitPriceCents < basePrice ? product.quantityThreshold : null

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    dialog.showModal()
    const handleClose = () => onClose()
    dialog.addEventListener('close', handleClose)
    return () => dialog.removeEventListener('close', handleClose)
  }, [onClose])

  const selectedOptions = useMemo(
    () =>
      product.optionGroups.flatMap((group) =>
        group.options
          .filter((option) => selections[group.id]?.includes(option.id))
          .map((option) => ({ id: option.id, groupName: group.name, name: option.name, priceDeltaCents: option.priceDeltaCents })),
      ),
    [product.optionGroups, selections],
  )
  const optionUnitCents = selectedOptions.reduce((sum, option) => sum + option.priceDeltaCents, 0)
  const pricing = tryCalculateQuantityPricing({
    quantity,
    unitPriceCents: basePrice,
    quantityPrices: product.quantityPrices,
    quantityThreshold: product.quantityThreshold ?? null,
    optionUnitCents,
  })

  function toggle(groupId: string, optionId: string, maxSelect: number) {
    setSelections((current) => {
      const values = current[groupId] ?? []
      if (values.includes(optionId)) return { ...current, [groupId]: values.filter((id) => id !== optionId) }
      if (maxSelect === 1) return { ...current, [groupId]: [optionId] }
      if (values.length >= maxSelect) { setError('Quitá una opción antes de elegir otra en este grupo.'); return current }
      return { ...current, [groupId]: [...values, optionId] }
    })
  }

  function submit(destination: 'primary' | 'list') {
    if (!pricing) { setError('El importe es demasiado alto. Reducí la cantidad.'); return }
    const send = destination === 'list' ? onSaveToList : onAdd
    if (!send) return
    const saving = planning || destination === 'list'
    if (!saving && !product.available) { setError('Este producto ya no está disponible.'); return }
    if (unavailableSelections.length) { setError('Revisá y quitá explícitamente las opciones que ya no están disponibles.'); return }
    if (selectedOptions.length > 30) {
      setError('El producto admite hasta 30 opciones seleccionadas.')
      return
    }
    for (const group of product.optionGroups) {
      const selectedCount = selections[group.id]?.length ?? 0
      const minimum = saving && group.required ? Math.max(1, group.minSelect) : group.minSelect
      if (selectedCount < minimum || selectedCount > group.maxSelect) {
        setError(`${group.name}: elegí entre ${minimum} y ${group.maxSelect}.`)
        return
      }
    }
    send({
      key: initialLine?.key ?? crypto.randomUUID(),
      productId: product.id,
      productName: cartProductName(product),
      productImagePath: product.imagePath,
      quantity,
      notes: saving ? '' : notes.trim(),
      unitPriceCents: basePrice,
      quantityPrices: product.quantityPrices,
      quantityThreshold: product.quantityThreshold ?? null,
      selectedOptions,
    })
    dialogRef.current?.close()
  }

  const image = responsiveAssetUrls(product.imagePath ?? product.family?.imagePath ?? null)
  const titleId = `product-dialog-title-${product.id}`
  return (
    <dialog
      ref={dialogRef}
      className="product-dialog"
      aria-labelledby={titleId}
      onClick={(event) => { if (event.target === dialogRef.current) dialogRef.current?.close() }}
    >
      <div className="relative flex max-h-[92dvh] flex-col overflow-hidden rounded-t-[2rem] bg-white shadow-2xl sm:rounded-[2rem]">
        <div className="min-h-0 overflow-y-auto overscroll-contain">
          <div className="absolute left-1/2 top-2 z-10 h-1 w-10 -translate-x-1/2 rounded-full bg-white/80 shadow-sm sm:hidden" aria-hidden />
          <button
            type="button"
            className="product-dialog-close absolute right-4 top-4 z-10 grid h-11 w-11 place-items-center rounded-full bg-stone-950/80 text-white shadow-lg backdrop-blur transition hover:bg-stone-950"
            onClick={() => dialogRef.current?.close()}
            aria-label="Cerrar"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
          {image.src ? (
            <img
              src={image.src}
              srcSet={image.srcSet}
              sizes="(min-width: 640px) 640px, 100vw"
              decoding="async"
              className={`h-52 w-full sm:h-64 ${restaurant.channel === 'store' ? 'bg-stone-50 object-contain p-4 sm:p-6' : 'product-dialog-photo object-cover'}`}
              alt={product.name}
            />
          ) : restaurant.channel === 'store' ? (
            <div className="grid h-32 place-items-center bg-stone-100 sm:h-44"><Package className="h-14 w-14 text-stone-400" aria-hidden /><span className="sr-only">Producto sin foto</span></div>
          ) : (
            <div className="product-dialog-placeholder grid h-44 place-items-center bg-orange-50 text-5xl sm:h-56" role="img" aria-label="Sin imagen"><Utensils aria-hidden /></div>
          )}
          <div className="product-dialog-body p-5 pb-6 sm:p-7 sm:pb-8">
            <div className="product-dialog-description pr-10">
              <h2 id={titleId} className="font-display text-2xl font-bold tracking-tight text-stone-950 sm:text-3xl">{product.family?.name ?? product.name}</h2>
              {product.family ? <label className="field mt-4"><span>Elegí tu variante</span><select value={product.id} onChange={event => onVariantChange(event.target.value)}>{variants.map(variant => <option key={variant.id} value={variant.id}>{variantLabel(variant) || variant.name} · {formatMoney(currentProductPrice(variant, now), restaurant.currencyCode, restaurant.locale)}{!variant.available ? ' · No disponible' : ''}</option>)}</select></label> : null}
              <p className="mt-2 text-sm leading-6 text-stone-600">{product.family?.description ?? product.description}</p>
              <p className="product-dialog-price mt-3 font-display text-xl font-bold text-stone-950">{formatMoney(basePrice, restaurant.currencyCode, restaurant.locale)}</p>
              {advertisedThreshold ? <p className="mt-3 text-sm font-bold text-emerald-800">Desde {advertisedThreshold.minimumQuantity} unidades: {formatMoney(advertisedThreshold.unitPriceCents, restaurant.currencyCode, restaurant.locale)} c/u</p> : null}
              {pricing?.appliedQuantityThreshold ? <p className="mt-1 text-sm text-emerald-800" role="status">Precio por cantidad aplicado a las {quantity} unidades.</p> : null}
              {advertisedQuantityPrices.length > 0 ? (
                <div className="product-dialog-promotions mt-3 flex flex-wrap gap-2" aria-label="Promociones por cantidad">
                  {advertisedQuantityPrices.map((rule) => (
                    <span key={rule.quantity} className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-800">
                      {rule.quantity} por {formatMoney(rule.totalPriceCents, restaurant.currencyCode, restaurant.locale)}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
            <div className="mt-6 space-y-6">
              {unavailableSelections.length ? <section className="rounded-xl bg-amber-50 p-3"><h3 className="font-semibold">Opciones que necesitan revisión</h3><p className="mt-1 text-sm">Conservamos tu elección anterior. Quitá cada opción que ya no existe y elegí un reemplazo si corresponde.</p>{unavailableSelections.map(option => <div key={option.id} className="mt-2 flex items-center justify-between gap-3"><span>{option.name}</span><button type="button" className="button-secondary" onClick={() => setRemovedOptions(previous => new Set([...previous, option.id]))}>Quitar {option.name}</button></div>)}</section> : null}
              {product.optionGroups.map((group) => (
                <fieldset key={group.id}>
                  <legend className="font-semibold text-stone-950">
                    {group.name}
                    <span className="ml-1 text-xs font-normal text-stone-500">{group.required ? 'Obligatorio' : 'Opcional'} · {group.maxSelect === 1 ? 'Elegí una' : `Hasta ${group.maxSelect}`}</span>
                  </legend>
                  <div className="mt-2 space-y-2">
                    {group.options.map((option) => (
                      <label key={option.id} className="flex min-h-12 cursor-pointer items-center justify-between gap-3 rounded-xl border border-stone-200 px-3 py-2 transition hover:border-stone-300 hover:bg-stone-50 has-checked:border-[var(--brand)] has-checked:bg-orange-50/50">
                        <span className="flex min-w-0 items-center gap-3">
                          <input
                            className="h-4 w-4 shrink-0 accent-[var(--brand)]"
                            type={group.maxSelect === 1 ? 'radio' : 'checkbox'}
                            name={group.id}
                            checked={selections[group.id]?.includes(option.id) ?? false}
                            onChange={() => toggle(group.id, option.id, group.maxSelect)}
                          />
                          <span className="text-sm font-medium text-stone-800">{option.name}</span>
                        </span>
                        {option.priceDeltaCents !== 0 ? <span className="shrink-0 text-sm font-semibold text-stone-700">+ {formatMoney(option.priceDeltaCents, restaurant.currencyCode, restaurant.locale)}</span> : null}
                      </label>
                    ))}
                  </div>
                </fieldset>
              ))}
              {planning ? (!product.available && <p className="text-sm text-amber-800">Sin disponibilidad hoy. Podés guardarlo para otra compra.</p>) : <label className="field">
                <span>Observaciones para este producto</span>
                <textarea maxLength={300} rows={3} value={notes} onChange={(event) => setNotes(event.target.value)} placeholder={restaurant.channel === 'store' ? 'Información adicional para el comercio' : 'Ej.: sin cebolla'} />
              </label>}
              {onSaveToList && <button type="button" className="store-save-list" onClick={() => submit('list')}>
                <Bookmark size={17} aria-hidden />Guardar en mi lista
              </button>}
              {error ? <p className="form-error" role="alert">{error}</p> : null}
            </div>
          </div>
        </div>
        <div
          className="product-dialog-actions sticky bottom-0 z-10 flex shrink-0 items-center gap-3 border-t border-stone-200 bg-white/95 px-4 pb-4 pt-3 shadow-[0_-10px_28px_rgba(41,37,36,.08)] backdrop-blur sm:gap-4 sm:px-7 sm:pb-6 sm:pt-4"
          style={{ paddingBottom: 'calc(1rem + env(safe-area-inset-bottom))' }}
        >
          <div className="flex shrink-0 items-center overflow-hidden rounded-xl border border-stone-300 bg-white">
            <button type="button" className="quantity-button" aria-label="Restar uno" onClick={() => setQuantity((value) => Math.max(1, value - 1))}><Minus aria-hidden /></button>
            {planning || maxQuantity !== undefined ? <StoreQuantityInput max={maximum} label={`Cantidad de ${product.name}`} quantity={quantity} onQuantityChange={setQuantity} />
              : <span className="w-8 text-center font-bold text-stone-950 sm:w-10" aria-live="polite">{quantity}</span>}
            <button type="button" className="quantity-button" aria-label="Sumar uno" disabled={quantity >= maximum} onClick={() => setQuantity(value => value + 1)}><Plus aria-hidden /></button>
          </div>
          <button type="button" disabled={!pricing || (!planning && !product.available)} className="button-primary min-w-0 flex-1 px-3 text-xs sm:px-4 sm:text-sm" onClick={() => submit('primary')}>
            <span className={planning ? 'leading-snug' : 'truncate'}>{initialLine ? 'Guardar cambios' : forList ? 'Agregar a la lista' : forHabitual ? 'Agregar al habitual' : 'Agregar'} · {pricing ? formatMoney(pricing.totalCents, restaurant.currencyCode, restaurant.locale) : 'Importe excesivo'}</span>
          </button>
        </div>
      </div>
    </dialog>
  )
}
