import { ArrowLeft, Minus, Package, Plus, Trash2 } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState, type CSSProperties } from 'react'
import { Link, useParams } from 'react-router'
import { EmptyState, ErrorPanel, LoadingScreen } from '../../components/Feedback'
import { formatMoney } from '../../lib/money'
import { tryCalculateCartLinePricing } from '../../lib/quantity-pricing'
import { responsiveAssetUrls } from '../../lib/images/responsive'
import { queryKeys } from '../../lib/queryKeys'
import { fetchPublicCatalogGroup } from '../public-menu/api'
import { ProductDialog } from '../public-menu/ProductDialog'
import { usePublicMenu } from '../public-menu/usePublicMenu'
import { CartStorageWarning } from './CartStorageWarning'
import { useCart } from './CartProvider'
import { validateCartLines } from './cartValidation'
import { describeOrderLimits, exceedsOrderLimits, MENU_ORDER_LIMITS, orderLimitsFor } from './cartOrderLimits'
import { commercePath, useCommerceChannel } from '../../lib/commerce-channel'
import { StorePurchaseSteps } from '../store/StorePurchaseSteps'
import { MenuIdentity } from '../public-menu/MenuIdentity'

export function CartPage() {
  const { restaurantSlug } = useParams()
  const channel = useCommerceChannel()
  const cart = useCart()
  const menu = usePublicMenu(restaurantSlug, channel, cart.lines.map((line) => line.productId))
  const [editingKey, setEditingKey] = useState<string | null>(null)
  const { activateRestaurant, reconcileProducts } = cart
  const products = menu.data?.categories.flatMap(category => category.products) ?? []
  const productById = new Map(products.map(product => [product.id, product]))
  const editingLine = cart.lines.find(line => line.key === editingKey)
  const editingProduct = editingLine ? productById.get(editingLine.productId) : undefined
  const editingGroupId = editingProduct?.family?.id ?? editingProduct?.id
  const editingGroup = useQuery({
    queryKey: queryKeys.publicCatalog.group(restaurantSlug, channel, editingGroupId),
    queryFn: () => fetchPublicCatalogGroup(restaurantSlug ?? '', editingGroupId ?? '', channel),
    enabled: Boolean(restaurantSlug && editingKey && editingGroupId),
    retry: 1,
  })
  useEffect(() => { if (restaurantSlug) activateRestaurant(restaurantSlug, channel) }, [activateRestaurant, restaurantSlug, channel])
  useEffect(() => {
    if (!menu.data || cart.restaurantSlug !== menu.data.restaurant.slug || (cart.channel ?? 'menu') !== channel) return
    reconcileProducts(menu.data.categories.flatMap(category => category.products))
  }, [cart.restaurantSlug, cart.channel, channel, menu.data, menu.dataUpdatedAt, menu.pricingTick, reconcileProducts])

  if (menu.isLoading) return <LoadingScreen />
  if (!menu.data) return <main className={`page-shell py-16 ${channel === 'menu' ? 'menu-experience menu-state' : ''}`}><ErrorPanel>No pudimos cargar el catálogo para actualizar tu carrito.</ErrorPanel></main>
  const restaurant = menu.data.restaurant
  if (cart.restaurantSlug !== restaurant.slug || (cart.channel ?? 'menu') !== channel) return <LoadingScreen label="Recuperando tu carrito…" />
  const issues = validateCartLines(cart.lines, products)
  const invalid = [...issues.values()].some(lineIssues => lineIssues.length > 0)
  const acceptsOrders = restaurant.acceptsOrders ?? restaurant.isOpen
  const limits = channel === 'store' ? orderLimitsFor(restaurant.maxOrderUnits) : MENU_ORDER_LIMITS
  const exceedsLimits = exceedsOrderLimits(limits, cart.lines.length, cart.itemCount)
  const canContinue = !cart.amountInvalid && !invalid && !menu.isFetching && !menu.refreshError && acceptsOrders && cart.subtotalCents >= restaurant.minimumOrderCents && !exceedsLimits
  const editingVariants = editingGroup.data?.group.variants ?? []
  const dialogProduct = editingVariants.find(product => product.id === editingLine?.productId) ?? editingProduct

  return <main
    className={`min-h-screen py-5 sm:py-8 ${channel === 'store' ? 'store-purchase store-cart-page' : 'menu-experience menu-purchase menu-cart-page'}`}
    style={(channel === 'store' ? { '--store-brand': restaurant.primaryColor || '#18181b', '--store-accent': restaurant.secondaryColor || '#f4f4f5' } : { '--brand': restaurant.primaryColor, '--brand-secondary': restaurant.secondaryColor }) as CSSProperties & Record<`--${string}`, string>}
  ><div className={`page-shell max-w-5xl ${channel === 'store' ? 'store-purchase-shell' : ''}`}>
    {channel === 'menu' ? <MenuIdentity restaurant={restaurant} /> : null}
    <Link to={commercePath(restaurant.slug, channel)} className={`inline-flex min-h-11 items-center gap-2 rounded-lg text-sm font-semibold text-stone-600 ${channel === 'store' ? 'store-purchase-back' : ''}`}><ArrowLeft className="h-4 w-4" aria-hidden />Volver {channel === 'store' ? 'a la tienda' : 'al menú'}</Link>
    {channel === 'store' ? <StorePurchaseSteps slug={restaurant.slug} current={1} /> : null}
    <div className={`mt-5 ${channel === 'store' ? 'store-purchase-heading' : ''}`}><h1 className="font-display text-3xl font-bold tracking-tight sm:text-4xl">{channel === 'store' ? 'Tu carrito' : 'Tu pedido'}</h1>
    <p className="mt-2 text-sm leading-6 text-stone-600">{channel === 'store' ? 'Revisá los productos y cantidades. Antes de confirmar vas a ver la entrega, el pago y el total final.' : 'Revisá cantidades y observaciones. Los precios se actualizan con el menú y se validan nuevamente al confirmar.'}</p></div>
    {channel === 'store' ? <p className="mt-2 text-sm leading-6 text-stone-600">{describeOrderLimits(limits)}</p> : null}
    {cart.storageWarning && <CartStorageWarning />}
    {channel === 'store' && cart.lines.length > 25 && <a href="#cart-summary" className="inline-flex min-h-11 items-center text-sm font-semibold underline">Ir al resumen · {cart.itemCount} unidades</a>}
    {cart.priceChanges?.length ? <p className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-950" role="status">Cambió el precio de {cart.priceChanges.join(', ')}. Revisá los importes actualizados antes de confirmar.</p> : null}
    {menu.isFetching ? <p className="mt-3 text-sm" role="status">Actualizando precios y disponibilidad…</p> : null}
    {menu.refreshError ? <p className="form-error mt-3" role="alert">No pudimos actualizar el catálogo. <button type="button" className="underline" onClick={() => void menu.refresh()}>Volver a intentar</button></p> : null}
    {editingKey && editingGroup.isLoading ? <p className="mt-3 text-sm" role="status">Cargando variantes disponibles…</p> : null}
    {editingKey && editingGroup.error ? <p className="form-error mt-3" role="alert">No pudimos cargar las variantes. <button type="button" className="underline" onClick={() => void editingGroup.refetch()}>Volver a intentar</button></p> : null}
    {cart.lines.length === 0 ? <div className="mt-8"><EmptyState title="El carrito está vacío" description="Elegí productos del catálogo para empezar." action={<Link className="button-primary" to={commercePath(restaurant.slug, channel)}>Explorar catálogo</Link>} /></div> : <div className="mt-8 grid gap-6 lg:grid-cols-[1fr_310px]">
      <section className="space-y-3" aria-label="Productos en el carrito">{cart.lines.map(line => {
        const image = responsiveAssetUrls(line.productImagePath)
        const product = productById.get(line.productId)
        const lineIssues = issues.get(line.key) ?? []
        const pricing = tryCalculateCartLinePricing(line)
        return <article key={line.key} aria-label={line.productName} className={`flex gap-4 rounded-3xl border bg-white p-4 ${lineIssues.length ? 'border-amber-400' : 'border-stone-200'} ${channel === 'store' ? 'store-cart-line' : ''}`}>
          {image.src ? <img src={image.src} srcSet={image.srcSet} sizes="96px" loading="lazy" decoding="async" alt="" className={`h-16 w-16 shrink-0 rounded-2xl object-contain sm:h-24 sm:w-24 ${channel === 'store' ? 'store-cart-line-media' : ''}`} /> : channel === 'store' ? <div className="store-cart-line-media grid h-16 w-16 shrink-0 place-items-center rounded-2xl sm:h-24 sm:w-24"><Package className="h-7 w-7 text-stone-400" aria-hidden /></div> : null}
          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2"><div><h2 className="font-display font-bold">{line.productName}</h2>{line.selectedOptions.length > 0 ? <p className="mt-1 text-xs leading-5 text-stone-500">{line.selectedOptions.map(option => option.name).join(' · ')}</p> : null}{line.notes ? <p className="mt-1 text-xs italic text-stone-500">“{line.notes}”</p> : null}</div><button className="icon-button text-red-700" onClick={() => cart.removeLine(line.key)} aria-label={`Quitar ${line.productName}`}><Trash2 className="h-4 w-4" aria-hidden /></button></div>
            {lineIssues.length ? <ul className="mt-3 space-y-1 rounded-xl bg-amber-50 p-3 text-sm text-amber-950">{lineIssues.map((issue, index) => <li key={`${issue.code}-${index}`}>{issue.message}</li>)}</ul> : null}
            {product && (product.available || product.family) ? <button className="mt-2 min-h-11 text-left text-sm font-semibold underline decoration-stone-300 underline-offset-4" type="button" aria-label={`${channel === 'store' ? 'Editar' : 'Editar detalles de'} ${line.productName}`} onClick={() => setEditingKey(line.key)}>{channel === 'store' ? product.family ? 'Cambiar variante y detalles' : 'Editar detalles' : 'Editar detalles'}</button> : null}
            {pricing?.appliedQuantityThreshold ? <p className="mt-2 text-sm text-emerald-800">{formatMoney(pricing.appliedQuantityThreshold.unitPriceCents, restaurant.currencyCode, restaurant.locale)} c/u desde {pricing.appliedQuantityThreshold.minimumQuantity} unidades{line.selectedOptions.some(option => option.priceDeltaCents > 0) ? ' · adicionales aparte' : ''}</p> : null}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3"><div className="flex items-center rounded-xl border border-stone-300"><button className="quantity-button-small h-11 w-11" onClick={() => cart.updateQuantity(line.key, line.quantity - 1)} aria-label={`Restar ${line.productName}`}><Minus aria-hidden /></button><span className="w-8 text-center text-sm font-bold" aria-live="polite">{line.quantity}</span><button className="quantity-button-small h-11 w-11" disabled={line.quantity >= limits.maxUnits} onClick={() => cart.updateQuantity(line.key, line.quantity + 1)} aria-label={`Sumar ${line.productName}`}><Plus aria-hidden /></button></div><p className="font-bold">{pricing ? formatMoney(pricing.totalCents, restaurant.currencyCode, restaurant.locale) : 'Revisá el importe'}</p></div>
          </div>
        </article>
      })}</section>
      <aside id="cart-summary" tabIndex={-1} className={`h-fit rounded-3xl p-5 lg:sticky lg:top-6 ${channel === 'store' ? 'store-cart-summary' : 'menu-order-summary'}`}>
        <h2 className="font-display text-xl font-bold">Resumen</h2><div className={`mt-5 flex justify-between text-sm ${channel === 'store' ? 'text-stone-600' : 'text-stone-300'}`}><span>Subtotal estimado</span><strong className={channel === 'store' ? 'text-stone-950' : 'text-white'}>{cart.amountInvalid ? '—' : formatMoney(cart.subtotalCents, restaurant.currencyCode, restaurant.locale)}</strong></div>
        <p className={`mt-3 text-xs leading-5 ${channel === 'store' ? 'text-stone-600' : 'text-stone-300'}`}>El envío y los ajustes por medio de pago se muestran en el siguiente paso, antes de confirmar.</p>
        {cart.amountInvalid && <p className="form-error mt-4" role="alert">El importe del carrito es demasiado alto. Reducí las cantidades para continuar.</p>}
        {invalid ? <p className="mt-4 rounded-xl bg-amber-300 p-3 text-xs font-semibold text-amber-950">Revisá los productos marcados antes de continuar. Conservamos tus notas y opciones.</p> : null}
        {channel === 'store' && !cart.amountInvalid && restaurant.minimumOrderCents > 0 ? <div className="mt-4 text-sm leading-6 text-stone-700">
          <p className="flex flex-wrap justify-between gap-x-2"><span>Mínimo de compra</span><strong className="text-stone-950">{formatMoney(restaurant.minimumOrderCents, restaurant.currencyCode, restaurant.locale)}</strong></p>
          {cart.subtotalCents < restaurant.minimumOrderCents ? <p className="mt-2 rounded-xl bg-amber-300 p-3 font-semibold text-amber-950">Faltan {formatMoney(restaurant.minimumOrderCents - cart.subtotalCents, restaurant.currencyCode, restaurant.locale)} para alcanzar el mínimo.</p> : null}
        </div> : null}
        {channel === 'menu' && cart.subtotalCents < restaurant.minimumOrderCents ? <p className="mt-4 rounded-xl bg-amber-300 p-3 text-xs font-semibold text-amber-950">Faltan {formatMoney(restaurant.minimumOrderCents - cart.subtotalCents, restaurant.currencyCode, restaurant.locale)} para el mínimo del comercio.</p> : null}
        {exceedsLimits ? <p className="mt-4 rounded-xl bg-red-200 p-3 text-xs font-semibold text-red-950" role={channel === 'store' ? 'status' : undefined}>{channel === 'store' ? `Tenés ${cart.lines.length} ${cart.lines.length === 1 ? 'renglón' : 'renglones'} y ${cart.itemCount} unidades. Reducí cantidades o quitá renglones para continuar.` : 'El pedido admite hasta 25 renglones y 100 unidades. Ajustá el carrito para continuar.'}</p> : null}
        {canContinue ? <Link className={channel === 'store' ? 'store-primary-action mt-5' : 'menu-primary-action mt-5'} to={commercePath(restaurant.slug, channel, '/checkout')}>Continuar</Link> : <button type="button" disabled className={channel === 'store' ? 'store-primary-action mt-5' : 'menu-primary-action mt-5'}>Continuar</button>}
        {!acceptsOrders ? <p className={`mt-3 text-center text-xs ${channel === 'store' ? 'text-amber-800' : 'text-amber-300'}`}>{channel === 'store' ? 'La tienda no recibe compras en este momento.' : 'El comercio está cerrado.'} Podés conservar el carrito para más tarde.</p> : null}
      </aside>
    </div>}
  </div>{editingLine && dialogProduct && editingVariants.length ? <ProductDialog key={editingLine.key} maxQuantity={channel === 'store' ? limits.maxUnits : undefined} product={dialogProduct} variants={editingVariants} restaurant={restaurant} initialLine={editingLine} onClose={() => setEditingKey(null)} onAdd={line => { cart.replaceLine(editingLine.key, line); setEditingKey(null) }} /> : null}</main>
}
