import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { invalidateCatalogQueries } from '../../lib/catalog-cache'
import { supabase } from '../../lib/supabase/client'
import { ABSOLUTE_MAX_UNITS, MAX_ORDER_UNITS, isCustomLimit } from '../cart/cartOrderLimits'

type Props = { restaurantId: string; slug: string }

export function StoreCartLimitSettings({ restaurantId, slug }: Props) {
  const client = useQueryClient()
  const queryKey = ['store-cart-capacity', restaurantId, slug] as const
  const [draft, setDraft] = useState<string | null>(null)
  const current = useQuery({
    queryKey,
    refetchOnWindowFocus: 'always',
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.rpc('get_store_cart_limit', { p_restaurant_slug: slug }).abortSignal(signal)
      if (error || (data !== null && !isCustomLimit(data))) throw new Error('Invalid order capacity')
      return data ?? MAX_ORDER_UNITS
    },
  })

  const save = useMutation({
    mutationFn: async (units: number) => {
      const { data, error } = await supabase.rpc('set_store_cart_limit', {
        p_restaurant_slug: slug, p_max_units: units,
      })
      if (error || data !== units) throw new Error('Order capacity not confirmed')
      return units
    },
    onSuccess: async units => {
      await client.cancelQueries({ queryKey })
      client.setQueryData(queryKey, units)
      setDraft(null)
      await invalidateCatalogQueries(client, restaurantId)
    },
    onError: () => { void client.invalidateQueries({ queryKey }) },
  })

  const value = draft ?? String(current.data ?? '')
  const units = Number(value)
  const valid = /^\d+$/.test(value) && isCustomLimit(units)
  const canSave = valid && current.isSuccess && current.data !== units && !save.isPending

  return <section className="form-card mt-5" aria-label="Capacidad del carrito">
    <h2 className="form-card-title">Capacidad del carrito</h2>
    <p className="settings-help mt-2">Se suman las unidades de todos los productos del pedido. Podés combinar tantos productos distintos como entren en ese total.</p>
    {current.isPending ? <p className="settings-help mt-3" role="status">Consultando el límite…</p>
      : current.isError ? <p className="form-error mt-3" role="alert">No pudimos consultar el límite. <button className="underline" type="button" onClick={() => void current.refetch()}>Volver a intentar</button></p>
      : <form className="mt-4" noValidate onSubmit={event => {
          event.preventDefault()
          if (canSave) save.mutate(units)
        }}>
        <div className="flex flex-wrap items-end gap-3">
          <label className="field min-w-0 flex-auto sm:max-w-xs">
            <span>Máximo de unidades por pedido</span>
            <input type="text" inputMode="numeric" autoComplete="off" value={value} disabled={save.isPending}
              aria-describedby="store-cart-capacity-help" aria-invalid={!valid}
              onChange={event => { setDraft(event.target.value); save.reset() }} />
          </label>
          <button className="button-primary min-h-11" type="submit" disabled={!canSave} aria-busy={save.isPending}>
            {save.isPending ? 'Guardando…' : 'Guardar límite'}
          </button>
        </div>
        <p className="settings-help mt-2" id="store-cart-capacity-help">De 1 a {ABSOLUTE_MAX_UNITS} unidades. El máximo inicial es {MAX_ORDER_UNITS}. Solo se aplica a la tienda online.</p>
        {!valid && <p className="form-error mt-2" role="alert">Ingresá un número entero entre 1 y {ABSOLUTE_MAX_UNITS}.</p>}
        {valid && units < current.data && <p className="settings-help mt-2" role="status">Los carritos que superen el nuevo máximo se conservarán. Antes de confirmar, el cliente tendrá que reducir las cantidades.</p>}
        {save.isError && <p className="form-error mt-2" role="alert">No pudimos confirmar el cambio. Verificá el límite guardado antes de volver a intentar.</p>}
        {save.isSuccess && save.data === current.data && <p className="settings-help mt-2" role="status">Límite guardado. Se admite hasta {current.data} {current.data === 1 ? 'unidad' : 'unidades'} por pedido.</p>}
      </form>}
  </section>
}
