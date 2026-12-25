import { AdminOrderStatus, paymentStatusLabel } from './CommerceOrderStatus'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, CheckCircle2, XCircle } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router'
import { z } from 'zod'
import { ErrorPanel } from '../../components/Feedback'
import { InlineFeedback, AdminLoading } from '../../components/AdminFeedback'
import { PageHeader } from '../../components/PageHeader'
import { formatMoney } from '../../lib/money'
import { supabase } from '../../lib/supabase/client'
import { useRestaurantScope } from '../restaurants/RestaurantScope'
import { adminOrderSchema, eventSchema, itemOptionSchema, itemSchema } from './orderSchemas'
import { formatDeliveryDate } from '../delivery/delivery-schedule'
import { OrderWhatsAppAction } from './OrderWhatsAppAction'
import { OrderAcceptAction } from './OrderAcceptAction'
import { OrderPreparation } from './OrderPreparation'
import { acceptanceOrder, invalidateOrderQueries, useOrderUpdates } from './orderAcceptance'
import { clearReverseAttempt, inventoryDetailSchema, inventoryOrderError, inventoryOutcomeLabel, isReversed, loadReverseAttempt, saveReverseAttempt, type ReverseAttempt } from './inventoryOrder'

import './order-workspace.css'

const returnStateSchema = z.object({
  ordersReturnTo: z.string().regex(/^\/admin\/pedidos(?:\?[^#]*)?$/),
})

export function OrderDetailPage() {
  const { orderId } = useParams()
  const location = useLocation()
  const scope = useRestaurantScope()
  const client = useQueryClient()
  const [cancelReason, setCancelReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const [received, setReceived] = useState(false)
  const [reverseKind, setReverseKind] = useState<'correction' | 'return'>('return')
  const [reverseReason, setReverseReason] = useState('')
  const [restock, setRestock] = useState<'' | 'yes' | 'no' | 'partial'>('')
  const [quantities, setQuantities] = useState<Record<string, string>>({})
  const [reverseConfirmed, setReverseConfirmed] = useState(false)
  const [pendingReverse, setPendingReverse] = useState<ReverseAttempt | null>(null)
  const [replacementSearch, setReplacementSearch] = useState('')
  const [replacementId, setReplacementId] = useState('')
  const [replacementReason, setReplacementReason] = useState('')
  const isAdmin = scope.selected?.role === 'restaurant_admin' || scope.selected?.role === 'super_admin'
  const returnState = returnStateSchema.safeParse(location.state)
  const ordersReturnTo = returnState.success ? returnState.data.ordersReturnTo : '/admin/pedidos'
  const detailState = { ordersReturnTo }

  useEffect(() => {
    setReceived(false)
    setPendingReverse(null)
    setError(null)
    if (!orderId) return
    try {
      const attempt = loadReverseAttempt(orderId)
      if (attempt) {
        setPendingReverse(attempt)
        setReverseKind(attempt.kind)
        setReverseReason(attempt.reason)
        setRestock(attempt.quantities ? 'partial' : attempt.restock ? 'yes' : 'no')
        setQuantities(Object.fromEntries((attempt.quantities ?? []).map((item) => [item.productId, String(item.quantity)])))
      }
    } catch { setError('No pudimos leer el intento anterior. Revisá la línea de tiempo antes de iniciar otra corrección.') }
  }, [orderId])
  const query = useQuery({
    queryKey: ['order-detail', scope.selected?.id, orderId],
    enabled: Boolean(scope.selected) && z.string().uuid().safeParse(orderId).success,
    queryFn: async () => {
      const restaurantId = scope.selected?.id ?? ''
      const orderResult = await supabase
        .from('orders')
        .select('*')
        .eq('id', orderId ?? '')
        .eq('restaurant_id', restaurantId)
        .single()
      if (orderResult.error) throw new Error('No se pudo cargar el pedido.')
      const order = adminOrderSchema.parse(orderResult.data)
      const [itemsResult, eventsResult] = await Promise.all([
        supabase.from('order_items')
          .select('*, options:order_item_options(id,order_item_id,group_name_snapshot,option_name_snapshot,price_delta_cents)', { count: 'exact' })
          .eq('order_id', order.id).eq('restaurant_id', restaurantId)
          .order('created_at', { referencedTable: 'options' }).order('created_at'),
        supabase.from('order_events').select('*').eq('order_id', order.id).eq('restaurant_id', restaurantId).order('created_at'),
      ])
      if (itemsResult.error || eventsResult.error) throw new Error('No se pudo cargar el pedido.')
      // The composite FK scopes each option to its tenant and item. Embedding
      // avoids a 900-ID URL and a global result cap on up to 27,000 options.
      const items = z.array(itemSchema.extend({ options: z.array(itemOptionSchema) })).parse(itemsResult.data)
      if (itemsResult.count != null && itemsResult.count !== items.length) {
        throw new Error('No pudimos cargar todos los productos del pedido.')
      }
      const options = items.flatMap(item => item.options)
      let inventory: z.infer<typeof inventoryDetailSchema> = { replacementOrderId: null, inventoryOperations: [] }
      if (order.inventory_tracked || isReversed(order) || order.replaces_order_id) {
        const details = await supabase.rpc('get_order_by_action', { p_action_id: order.action_id })
        if (details.error) throw new Error('No se pudo cargar el historial de inventario del pedido.')
        inventory = inventoryDetailSchema.parse(details.data)
      }
      return { order, items, options, events: z.array(eventSchema).parse(eventsResult.data), inventory }
    },
  })
  useOrderUpdates(query.data?.order.restaurant_id, query.data?.order.id, query.data?.order.action_id)
  const replacements = useQuery({
    queryKey: ['order-replacements', scope.selected?.id, orderId, replacementSearch],
    enabled: Boolean(isAdmin && query.data && isReversed(query.data.order) && !query.data.inventory.replacementOrderId),
    queryFn: async () => {
      let request = supabase.from('orders').select('id,display_number,customer_name').eq('restaurant_id', scope.selected?.id ?? '').in('status', ['generated', 'whatsapp_opened']).is('replaces_order_id', null).order('created_at', { ascending: false }).limit(25)
      const search = replacementSearch.trim().replace(/[%_]/g, '')
      if (search) request = request.ilike('display_number', `%${search}%`)
      const { data, error: loadError } = await request
      if (loadError) throw new Error('No se pudieron consultar los pedidos pendientes.')
      return z.array(z.object({ id: z.string().uuid(), display_number: z.string(), customer_name: z.string() })).parse(data)
    },
  })

  if (query.isLoading) return <AdminLoading label="Cargando pedido…" />
  if (query.error || !query.data) {
    return <ErrorPanel>{query.error?.message ?? 'Pedido inexistente o sin acceso.'}</ErrorPanel>
  }

  const { order, items, options, events, inventory } = query.data
  const deliveredStockIds = new Set(inventory.inventoryOperations
    .filter(operation => operation.kind === 'delivery')
    .flatMap(operation => operation.result.items.map(item => item.productId)))
  const deliveredProducts = new Map<string, { name: string; quantity: number }>()
  for (const item of items) {
    if (item.product_id && deliveredStockIds.has(item.product_id)) deliveredProducts.set(item.product_id, { name: item.product_name_snapshot, quantity: (deliveredProducts.get(item.product_id)?.quantity ?? 0) + item.quantity })
  }

  async function refreshOrder() {
    await invalidateOrderQueries(client, order.restaurant_id, order.action_id)
  }

  async function mutate(name: 'complete_order' | 'cancel_order') {
    if (running.current) return
    setError(null)
    if (order.restaurant_id !== scope.selected?.id) {
      setError('El pedido no pertenece al comercio seleccionado.')
      return
    }
    const args = name === 'complete_order'
      ? { p_order_id: order.id }
      : { p_order_id: order.id, p_reason: cancelReason.trim() }
    if (name === 'cancel_order' && cancelReason.trim().length < 3) {
      setError('Ingresá un motivo de cancelación.')
      return
    }
    if (name === 'complete_order' && !received) { setError('Confirmá primero que el cliente recibió o retiró todo el pedido.'); return }
    running.current = true
    setBusy(true)
    try {
      const { error: rpcError } = await supabase.rpc(name, args)
      if (rpcError) throw rpcError
    } catch (failure) { setError(inventoryOrderError(failure)) }
    finally { await refreshOrder(); running.current = false; setBusy(false) }
  }

  async function reverse() {
    if (running.current || !isAdmin || scope.selected?.id !== order.restaurant_id) return
    setError(null)
    if (!reverseConfirmed || reverseReason.trim().length < 3 || !restock || (reverseKind === 'correction' && restock !== 'yes')) { setError('Indicá el motivo, el destino de la mercadería y confirmá la operación completa.'); return }
    let parts: { productId: string; quantity: number }[] | undefined
    if (restock === 'partial') {
      parts = [...deliveredProducts].map(([productId]) => ({ productId, quantity: Number(quantities[productId]) }))
      if (!parts.length || parts.some((item) => !quantities[item.productId]?.trim() || !Number.isSafeInteger(item.quantity) || item.quantity < 0 || item.quantity > (deliveredProducts.get(item.productId)?.quantity ?? 0))) { setError('Ingresá las unidades vendibles de cada producto, entre cero y la cantidad entregada.'); return }
    }
    running.current = true
    setBusy(true)
    try {
      const attempt = pendingReverse ?? { operationId: crypto.randomUUID(), kind: reverseKind, restock: restock !== 'no', reason: reverseReason.trim(), ...(parts ? { quantities: parts } : {}) }
      saveReverseAttempt(order.id, attempt)
      setPendingReverse(attempt)
      const response = await supabase.rpc('reverse_order_inventory', { p_order_id: order.id, p_operation_id: attempt.operationId, p_kind: attempt.kind, p_restock: attempt.restock, p_reason: attempt.reason, ...(attempt.quantities ? { p_restock_quantities: attempt.quantities } : {}) })
      if (response.error) throw response.error
      const result = z.object({ operationId: z.string().uuid(), orderId: z.string().uuid() }).parse(response.data)
      if (result.operationId !== attempt.operationId || result.orderId !== order.id) throw new Error('Invalid operation response')
      clearReverseAttempt(order.id)
      setPendingReverse(null)
    } catch (failure) { setError(inventoryOrderError(failure)) }
    finally { await refreshOrder(); running.current = false; setBusy(false) }
  }

  async function linkReplacement() {
    if (running.current || !isAdmin || scope.selected?.id !== order.restaurant_id) return
    if (!replacementId || replacementReason.trim().length < 3) { setError('Seleccioná el pedido pendiente y explicá por qué reemplaza al original.'); return }
    running.current = true
    setBusy(true)
    setError(null)
    try {
      const response = await supabase.rpc('link_order_replacement', { p_original_order_id: order.id, p_replacement_order_id: replacementId, p_reason: replacementReason.trim() })
      if (response.error) throw response.error
    } catch (failure) { setError(inventoryOrderError(failure)) }
    finally { await refreshOrder(); running.current = false; setBusy(false) }
  }

  const deliveryAddress = [
    order.delivery_address,
    order.delivery_neighborhood,
    order.delivery_city,
  ].filter(Boolean).join(', ')

  return <>
    <PageHeader
      title={order.display_number}
      description={`Creado ${new Date(order.created_at).toLocaleString('es-AR')}`}
      actions={<Link className="button-secondary" to={ordersReturnTo}><ArrowLeft className="h-4 w-4" />Volver</Link>}
    />
    {error ? <InlineFeedback tone="error" className="mb-4">{error}</InlineFeedback> : null}
    <section className="admin-toolbar order-detail-status flex flex-wrap justify-between" aria-label="Estado del pedido">
      <AdminOrderStatus order={order} />
      <OrderAcceptAction key={order.id} order={acceptanceOrder(order)} showDescription disabled={busy} />
    </section>
    <div className="order-detail-content">
      <aside className="order-detail-context" aria-label="Cliente y seguimiento">
        <section id="cliente-entrega" className="form-card scroll-mt-20">
          <div className="order-detail-card-heading"><h2 className="form-card-title">Cliente y entrega</h2><OrderWhatsAppAction order={order} businessName={scope.selected?.name ?? ''} showLabel /></div>
          <dl className="order-detail-summary text-sm">
            <Info label="Cliente" value={order.customer_name} />
            <Info label="Teléfono" value={order.customer_phone} />
            <Info label="Modalidad" value={order.fulfillment_type === 'delivery' ? 'Envío' : 'Retiro'} />
            {order.seller_name ? <Info label="Vendedor" value={order.seller_name} /> : null}
            {order.estimated_delivery_date ? <Info label="Entrega estimada" value={`${formatDeliveryDate(order.estimated_delivery_date)} · a confirmar`} /> : null}
            <Info label="Pago" value={order.payment_method_name_snapshot} /><Info label="Canal" value={order.channel === 'store' ? 'Tienda online' : 'Menú digital'} />{order.checkout_mode === 'online' ? <Info label="Estado del cobro" value={paymentStatusLabel(order.payment_status)} /> : null}
            {deliveryAddress ? <Info label="Dirección" value={deliveryAddress} /> : null}
            {order.delivery_floor ? <Info label="Piso" value={order.delivery_floor} /> : null}
            {order.delivery_apartment ? <Info label="Departamento" value={order.delivery_apartment} /> : null}
            {order.delivery_reference ? <Info label="Referencia" value={order.delivery_reference} /> : null}
            {order.customer_notes ? <Info label="Observaciones" value={order.customer_notes} /> : null}
            {order.payment_transfer_alias_snapshot ? <Info label="Alias de transferencia" value={order.payment_transfer_alias_snapshot} /> : null}
            {order.payment_account_holder_snapshot ? <Info label="Titular" value={order.payment_account_holder_snapshot} /> : null}
            {order.payment_bank_name_snapshot ? <Info label="Banco" value={order.payment_bank_name_snapshot} /> : null}
            {order.payment_instructions_snapshot ? <Info label="Instrucciones de pago" value={order.payment_instructions_snapshot} /> : null}
          </dl>
        </section>
        {order.status === 'accepted' ? <section className="form-card">
          <h2 className="form-card-title">Acciones operativas</h2>
          {order.channel === 'store' ? <p className="mt-3 text-sm text-stone-600">Revisá los faltantes con el cliente durante la preparación.</p> : null}
          <p className="mt-3 text-sm">Confirmá la {order.fulfillment_type === 'delivery' ? 'recepción del cliente' : 'entrega durante el retiro'} cuando haya recibido todo el pedido.{order.inventory_tracked?' Se descontará la existencia física reservada.':''} No confirma el cobro.</p>
          <label className="mt-4 flex items-start gap-3 text-sm"><input type="checkbox" checked={received} disabled={busy} onChange={(event)=>setReceived(event.target.checked)}/>Confirmo que el cliente {order.fulfillment_type==='delivery'?'recibió':'retiró'} todo el pedido.</label>
          <div className="mt-4 flex flex-col gap-3 sm:flex-row">
            <button className="button-primary" disabled={busy||!received} onClick={() => void mutate('complete_order')}><CheckCircle2 className="h-4 w-4" />{order.fulfillment_type==='delivery'?'Confirmar recepción':'Confirmar retiro'}</button>
          </div>
          <details className="admin-disclosure mt-5"><summary>Cancelar pedido</summary><div className="mt-4 flex flex-col gap-3">
            <input aria-label="Motivo de cancelación" disabled={busy} className="min-h-11 rounded-xl border border-stone-300 px-3" placeholder="Motivo de cancelación" maxLength={300} value={cancelReason} onChange={(event) => setCancelReason(event.target.value)} />
            <button className="button-danger" disabled={busy} onClick={() => void mutate('cancel_order')}><XCircle className="h-4 w-4" />Cancelar{order.inventory_tracked?' y liberar reserva':''}</button>
          </div>{order.checkout_mode === 'online' ? <p className="mt-3 text-xs text-stone-500">Cancelar un pedido no devuelve el pago. Los reintegros se gestionan en Mercado Pago.</p> : null}</details>
        </section> : null}

    {order.inventory_tracked || order.replaces_order_id || isReversed(order) ? <details className="admin-disclosure" open={isReversed(order) || undefined}>
      <summary>Entrega e inventario</summary><div className="text-sm leading-6 text-stone-600">
      <p className="mt-3">{isReversed(order) ? inventoryOutcomeLabel[order.inventory_outcome] : order.status === 'accepted' ? 'Unidades reservadas. Pendiente de recepción del cliente o retiro.' : order.inventory_outcome === 'delivered' ? 'Entrega vigente: existencia física descontada.' : order.checkout_mode === 'online' ? 'El checkout reserva las unidades antes del pago. La existencia física se descuenta al confirmar recepción o retiro.' : 'La reserva se realiza al aceptar; la existencia física se descuenta al confirmar recepción o retiro.'}</p>
      {isReversed(order) ? <p className="mt-2 text-sm">Se conserva el pedido original. Su importe no se suma como venta vigente. Esto no registra un reintegro de dinero.</p> : null}
      <div className="mt-3 flex flex-wrap gap-4 text-sm">
        {order.replaces_order_id?<Link className="underline" to={`/admin/pedidos/${order.replaces_order_id}`} state={detailState}>Ver pedido reemplazado</Link>:null}
        {order.root_order_id && order.root_order_id !== order.id && order.root_order_id !== order.replaces_order_id?<Link className="underline" to={`/admin/pedidos/${order.root_order_id}`} state={detailState}>Ver pedido original de la operación</Link>:null}
        {inventory.replacementOrderId?<Link className="underline" to={`/admin/pedidos/${inventory.replacementOrderId}`} state={detailState}>Ver pedido de reemplazo</Link>:null}
      </div>
      {order.replacement_reason?<p className="mt-3 text-sm">Motivo del reemplazo: {order.replacement_reason}</p>:null}
    </div></details>:null}
        <details className="admin-disclosure"><summary>Línea de tiempo</summary>
        <ol className="mt-5 space-y-5 border-l-2 border-stone-200 pl-5">
          {events.map((event) => <li className="relative" key={event.id}>
            <span className="absolute -left-[27px] top-1 h-3 w-3 rounded-full bg-orange-600 ring-4 ring-white" />
            <strong className="block text-sm">{event.event_type.replace(/_/g, ' ')}</strong>
            <time className="text-xs text-stone-500">{new Date(event.created_at).toLocaleString('es-AR')}</time>
            {event.actor_user_id ? <p className="mt-1 text-xs text-stone-500">Usuario …{event.actor_user_id.slice(-8)}</p> : null}
          </li>)}
        </ol>
        {inventory.inventoryOperations.length?<><h3 className="mt-6 font-semibold">Movimientos de inventario</h3><ol className="mt-4 space-y-4">{inventory.inventoryOperations.map((operation)=><li key={operation.id} className="text-sm"><strong>{{reserve:'Reserva confirmada',payment_hold:'Reserva temporal de pago',payment_release:'Reserva de pago liberada',delivery:'Entrega confirmada',release:'Reserva liberada',correction:'Entrega corregida',return:'Devolución completa'}[operation.kind]??operation.kind}</strong><p className="text-xs text-stone-500">{new Date(operation.createdAt).toLocaleString('es-AR')}{operation.actorUserId?` · Usuario …${operation.actorUserId.slice(-8)}`:''}</p>{operation.reason?<p>{operation.reason}</p>:null}{operation.result.restockQuantities?.map((part)=><p key={part.productId}>{items.find(item => item.product_id === part.productId)?.product_name_snapshot??'Producto'}: {part.quantity} unidades repuestas como vendibles.</p>)}{operation.result.restocked!==undefined?<p>{operation.result.restocked?'Con reposición de unidades vendibles.':'Sin reposición al stock vendible.'}</p>:null}</li>)}</ol></>:null}
        </details>
      </aside>
      <div className="order-detail-primary">
        {order.channel === 'store' && order.status === 'accepted' ? <OrderPreparation key={`${order.restaurant_id}:${order.id}`} restaurantId={order.restaurant_id} orderId={order.id} orderNumber={order.display_number} items={items} options={options} initiallyOpen={location.hash === '#preparacion'} /> : null}
        <section className="form-card">
          <h2 className="form-card-title">Productos</h2>
          <div className="mt-3 divide-y divide-stone-200">
            {items.map((item) => <article className="py-3 first:pt-0" key={item.id}>
              <div className="order-detail-line">
                <div><strong>{item.quantity} × {item.product_name_snapshot}</strong><p className="text-xs text-stone-500">{item.product_code_snapshot}</p></div>
                <strong>{formatMoney(item.line_total_cents, order.currency_code)}</strong>
              </div>
              {Object.keys(item.variant_attributes_snapshot).length ? <p className="mt-1 text-sm text-stone-600" aria-label="Variante elegida">{Object.entries(item.variant_attributes_snapshot).map(([attribute, value]) => `${attribute}: ${value}`).join(' · ')}</p> : null}
              {item.options.map((option) => <p key={option.id} className="mt-1 pl-4 text-sm text-stone-600">· {option.group_name_snapshot}: {option.option_name_snapshot}{Number(option.price_delta_cents) ? ` (+${formatMoney(option.price_delta_cents, order.currency_code)})` : ''}</p>)}
              {item.pricing_mode_snapshot === 'quantity' ? <p className="mt-1 text-xs font-semibold text-emerald-700">{item.pricing_breakdown_snapshot.quantityPricingType === 'threshold' && item.pricing_breakdown_snapshot.appliedUnitPriceCents !== undefined
                ? `Desde ${item.pricing_breakdown_snapshot.minimumQuantity} unidades · ${formatMoney(item.pricing_breakdown_snapshot.appliedUnitPriceCents, order.currency_code)} c/u`
                : `Promo por cantidad aplicada · base ${formatMoney(item.base_subtotal_cents, order.currency_code)}`}</p> : null}
              {item.notes ? <p className="mt-2 text-sm italic text-stone-500">“{item.notes}”</p> : null}
            </article>)}
          </div>
          <dl className="mt-5 space-y-2 border-t border-stone-200 pt-4 text-sm">
            <Total label="Subtotal" value={order.subtotal_cents} currency={order.currency_code} />
            <Total label="Descuento" value={-Number(order.discount_cents)} currency={order.currency_code} />
            <Total label="Recargo" value={order.surcharge_cents} currency={order.currency_code} />
            <Total label="Envío" value={order.delivery_fee_cents} currency={order.currency_code} />
            <div className="order-detail-total pt-2 text-xl font-bold"><dt>Total</dt><dd>{formatMoney(order.total_cents, order.currency_code)}</dd></div>
          </dl>
        </section>
        {isAdmin && order.status === 'completed' && order.inventory_outcome === 'delivered' ? <details className="admin-disclosure" open={Boolean(pendingReverse) || undefined}>
          <summary>Devolución o corrección completa</summary><div className="mt-4">
          <p className="mt-3 text-sm">Se conserva el historial del pedido. Esta operación no registra cobros ni reintegros.</p>
          {pendingReverse?<p className="mt-3 rounded-xl bg-amber-50 p-3 text-sm">Hay un intento pendiente de confirmación. Reintentá estos mismos datos para recuperar su resultado.</p>:null}
          <label className="field mt-4"><span>Qué ocurrió</span><select className="order-reversal-kind" disabled={busy||!!pendingReverse} value={reverseKind} onChange={(event)=>{setReverseKind(event.target.value as typeof reverseKind);setRestock('');setReverseConfirmed(false)}}><option value="return">Se recibió la devolución de todo el pedido</option><option value="correction">La entrega se marcó por error y no ocurrió</option></select></label>
          <label className="field mt-4"><span>Motivo</span><textarea disabled={busy||!!pendingReverse} value={reverseReason} maxLength={500} onChange={(event)=>setReverseReason(event.target.value)}/></label>
          <label className="field mt-4"><span>Mercadería que queda vendible</span><select disabled={busy||!!pendingReverse} value={restock} onChange={(event)=>setRestock(event.target.value as typeof restock)}><option value="">Seleccioná el destino</option><option value="yes">Todo vuelve a estar disponible para vender</option>{reverseKind==='return'?<><option value="no">Nada vuelve al stock vendible</option>{deliveredProducts.size > 0 ? <option value="partial">Sólo una parte vuelve al stock vendible</option> : null}</>:null}</select></label>
          {deliveredProducts.size === 0 ? <p className="mt-2 text-sm text-stone-500">Este pedido se entregó sin descontar stock. La devolución conserva las cantidades actuales.</p> : null}
          {restock==='partial'?<div className="mt-4 space-y-3"><p className="text-sm">Se recibió el pedido completo. Indicá solamente las unidades vendibles que se reponen.</p>{[...deliveredProducts].map(([productId,product])=><label key={productId} className="field"><span>{product.name} · recibidas {product.quantity}</span><input type="number" min={0} max={product.quantity} step={1} disabled={busy||!!pendingReverse} value={quantities[productId]??''} onChange={(event)=>setQuantities((value)=>({...value,[productId]:event.target.value}))}/></label>)}</div>:null}
          <label className="mt-4 flex items-start gap-3 text-sm"><input type="checkbox" disabled={busy} checked={reverseConfirmed} onChange={(event)=>setReverseConfirmed(event.target.checked)}/>{reverseKind==='return'?'Confirmo que se recibió la devolución completa y revisé la cantidad vendible.':'Confirmo que no hubo entrega real y toda la mercadería sigue disponible.'}</label>
          <button className="button-danger mt-4" disabled={busy||!reverseConfirmed} onClick={()=>void reverse()}>{pendingReverse?'Reintentar misma operación':reverseKind==='return'?'Registrar devolución completa':'Corregir entrega marcada por error'}</button>
        </div></details>:null}
        {isAdmin && isReversed(order) && !inventory.replacementOrderId ? <section className="form-card">
          <h2 className="form-card-title">Vincular un pedido de reemplazo</h2>
          <p className="mt-3 text-sm">Seleccioná un pedido nuevo todavía pendiente. Quedará en la misma operación comercial; una compra nueva e independiente debe conservarse separada.</p>
          <label className="field mt-4"><span>Buscar por número de pedido</span><input value={replacementSearch} disabled={busy} onChange={(event)=>setReplacementSearch(event.target.value)} placeholder="PED-…"/></label>
          <label className="field mt-4"><span>Pedido pendiente</span><select value={replacementId} disabled={busy||replacements.isLoading} onChange={(event)=>setReplacementId(event.target.value)}><option value="">Seleccioná un pedido</option>{replacements.data?.map((candidate)=><option key={candidate.id} value={candidate.id}>{candidate.display_number} · {candidate.customer_name}</option>)}</select></label>
          {replacements.error?<p role="alert" className="form-error mt-3">{replacements.error.message}</p>:<p className="mt-2 text-xs text-stone-500">Hasta 25 pedidos recientes; buscá el número para encontrar otro.</p>}
          <label className="field mt-4"><span>Motivo del reemplazo</span><textarea maxLength={500} value={replacementReason} disabled={busy} onChange={(event)=>setReplacementReason(event.target.value)}/></label>
          <button className="button-secondary mt-4" disabled={busy||!replacementId} onClick={()=>void linkReplacement()}>Vincular como reemplazo</button>
        </section>:null}
      </div>
    </div>
  </>
}

function Total({ label, value, currency }: { label: string; value: number | string; currency: string }) {
  if (Number(value) === 0) return null
  return <div className="order-detail-total"><dt>{label}</dt><dd>{formatMoney(value, currency)}</dd></div>
}

function Info({ label, value }: { label: string; value: string }) {
  return <div><dt className="text-xs font-medium text-stone-500">{label}</dt><dd className="mt-0.5 leading-5">{value}</dd></div>
}
