import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../../lib/supabase/client'

export function StoreAccountSettings({ slug }: { slug: string }) {
  const cache = useQueryClient()
  const key = ['admin-store-account', slug]
  const flag = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => {
      const result = await supabase.rpc('get_store_account_enabled', { p_restaurant_slug: slug }).abortSignal(signal)
      if (result.error || typeof result.data !== 'boolean') throw new Error()
      return result.data
    },
  })
  const update = useMutation({
    mutationFn: async (enabled: boolean) => {
      const result = await supabase.rpc('set_store_account_enabled', { p_restaurant_slug: slug, p_enabled: enabled })
      if (result.error || result.data !== enabled) throw new Error()
      return enabled
    },
    onSuccess: value => { cache.setQueryData(key, value) },
  })
  return <section className="form-card mt-5" aria-labelledby="store-account-title">
    <div className="settings-panel-heading">
      <h2 className="form-card-title" id="store-account-title">Mis pedidos</h2>
      {flag.isSuccess && <span className="status-badge">{flag.data ? 'Habilitado' : 'Deshabilitado'}</span>}
    </div>
    <p className="settings-help mt-2">Tus clientes podrán ingresar con un código por correo electrónico para guardar compras, editar sus habituales y volver a pedir. Siempre podrán comprar como invitados.</p>
    {flag.isError ? <button type="button" className="button-secondary mt-4" onClick={() => void flag.refetch()}>Reintentar consulta de Mis pedidos</button> :
      <button type="button" disabled={!flag.isSuccess || update.isPending} className="button-secondary mt-4" onClick={() => update.mutate(!flag.data)}>
        {update.isPending ? 'Guardando…' : flag.data ? 'Deshabilitar Mis pedidos' : 'Habilitar Mis pedidos'}
      </button>}
    {update.isError && <p className="form-error" role="alert">No se pudo guardar. Revisá tus permisos y volvé a intentar.</p>}
    {update.isSuccess && <p className="settings-help mt-2" role="status">{update.data ? 'Mis pedidos está disponible en esta tienda.' : 'Mis pedidos quedó oculto. Se conserva el historial.'}</p>}
  </section>
}
