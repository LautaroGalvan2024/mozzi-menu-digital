import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../../lib/supabase/client'
import { notifyBuyerSettings } from '../account/availability'

type Feature = 'account' | 'replenishment'

const settingKey = (slug: string, feature: Feature) => ['admin-store-buyer', slug, feature] as const

function useBuyerSetting(slug: string, feature: Feature, enabled = true) {
  const client = useQueryClient()
  const queryKey = settingKey(slug, feature)
  const query = useQuery({
    queryKey, enabled,
    refetchOnWindowFocus: 'always',
    queryFn: async ({ signal }) => {
      const result = await supabase.rpc(`get_store_${feature}_enabled`, { p_restaurant_slug: slug }).abortSignal(signal)
      if (result.error || typeof result.data !== 'boolean') throw new Error()
      return result.data
    },
  })
  const mutation = useMutation({
    mutationFn: async (value: boolean) => {
      const result = await supabase.rpc(`set_store_${feature}_enabled`, { p_restaurant_slug: slug, p_enabled: value })
      if (result.error || result.data !== value) throw new Error()
      return value
    },
    onSuccess: async value => {
      await client.cancelQueries({ queryKey })
      client.setQueryData(queryKey, value)
      if (feature === 'account' && !value) {
        const dependent = settingKey(slug, 'replenishment')
        await client.cancelQueries({ queryKey: dependent })
        client.setQueryData(dependent, false)
      }
      notifyBuyerSettings(slug)
    },
    onError: () => { void client.invalidateQueries({ queryKey: ['admin-store-buyer', slug] }) },
  })
  return { query, mutation }
}

type SettingProps = ReturnType<typeof useBuyerSetting> & {
  title: string
  locked: boolean
  description: string
  offMessage: string
}

function BuyerSetting({ title, description, offMessage, query, mutation, locked }: SettingProps) {
  return <>
    <div className="settings-panel-heading">
      <h2 className="form-card-title">{title}</h2>
      {query.isSuccess && <span className="status-badge">{query.data ? 'Habilitado' : 'Deshabilitado'}</span>}
    </div>
    <p className="settings-help mt-2">{description}</p>
    {query.isError
      ? <button type="button" className="button-secondary mt-4" onClick={() => void query.refetch()}>Reintentar consulta de {title}</button>
      : <button type="button" disabled={!query.isSuccess || locked || mutation.isPending} className="button-secondary mt-4"
          onClick={() => mutation.mutate(!query.data)}>
          {mutation.isPending ? 'Guardando…' : `${query.data ? 'Deshabilitar' : 'Habilitar'} ${title}`}
        </button>}
    {mutation.isError && <p className="form-error" role="alert">No se pudo guardar. Revisá tus permisos y volvé a intentar.</p>}
    {mutation.isSuccess && mutation.data === query.data && <p className="settings-help mt-2" role="status">
      {mutation.data ? `${title} está disponible en esta tienda.` : offMessage}
    </p>}
  </>
}

export function StoreAccountSettings({ slug }: { slug: string }) {
  const account = useBuyerSetting(slug, 'account')
  const enabled = account.query.isSuccess && account.query.data
  const list = useBuyerSetting(slug, 'replenishment', enabled)
  return <>
    <section className="form-card mt-5" aria-label="Mis pedidos">
      <BuyerSetting {...account} title="Mis pedidos" locked={list.mutation.isPending}
        description="Tus clientes podrán ingresar con un código por correo electrónico para guardar compras y volver a pedir. Siempre podrán comprar como invitados. Si deshabilitás Mis pedidos también se cerrarán las sesiones y se ocultará la lista de reposición."
        offMessage="Mis pedidos quedó oculto. Se conserva el historial. Al volver a habilitarlo, podés activar la lista por separado." />
    </section>
    <section className="form-card mt-5" aria-label="Mi lista de reposición">
      {enabled ? <BuyerSetting {...list} title="Mi lista de reposición" locked={account.mutation.isPending}
        description="Tus clientes pueden guardar los productos que compran seguido y elegir qué reponer con los precios de hoy. Al deshabilitarla, se oculta la opción y las listas quedan guardadas. Mis pedidos y la compra como invitado siguen funcionando."
        offMessage="La opción quedó oculta. Los clientes recuperarán sus listas cuando la vuelvas a habilitar." />
        : <>
          <h2 className="form-card-title">Mi lista de reposición</h2>
          <p className="settings-help mt-2">Tus clientes podrán guardar productos y cantidades para sus próximas compras. Primero habilitá Mis pedidos para que cada persona acceda a su lista con su correo.</p>
        </>}
    </section>
  </>
}
