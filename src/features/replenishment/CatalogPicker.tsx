import { Plus } from 'lucide-react'
import { useState } from 'react'
import { currentProductPrice, formatMoney } from '../../lib/money'
import { useDebouncedValue } from '../../lib/useDebouncedValue'
import type { PublicProduct, PublicRestaurant } from '../../types/domain'
import { usePublicStoreCatalog } from '../public-menu/usePublicCatalog'
import { ListSearch, LoadError, ProductIdentity } from './ListControls'

export function CatalogPicker({ restaurant, now, category, choose }: {
  restaurant: PublicRestaurant
  now: Date
  category: string
  choose: (product: PublicProduct, variants: PublicProduct[], now: Date) => void
}) {
  const [search, setSearch] = useState('')
  const [categoryId, setCategoryId] = useState(category)
  const query = useDebouncedValue(search.trim(), 250)
  const catalog = usePublicStoreCatalog(restaurant.slug, 'all', categoryId, query, 12)
  const serverNow = catalog.serverNow ? new Date(catalog.serverNow) : now
  const updating = query !== search.trim() || catalog.isLoading || catalog.isShowingPreviousResults
  return <section>
    <ListSearch label="Buscar por nombre o código" value={search} onSearch={setSearch} />
    {categoryId && <button type="button" className="repl-link" onClick={() => setCategoryId('')}>
      {catalog.meta.data?.categories.find(item => item.id === categoryId)?.name ?? 'Mismo rubro'} · Ver todos los rubros
    </button>}
    {catalog.pages.isError || catalog.meta.isError || catalog.refreshError
      ? <LoadError busy={catalog.isUpdating} error="No pudimos consultar el catálogo." retry={() => {
          void catalog.meta.refetch()
          void catalog.pages.refetch()
        }} />
      : updating ? <p role="status">Buscando productos…</p>
      : !catalog.groups.length ? <p className="repl-message" role="status">No encontramos productos. Probá con otro nombre o código.</p>
      : <>
        <ul>{catalog.groups.map(group => {
          const product = group.variants.find(variant => variant.available) ?? group.variants[0]
          if (!product) return null
          return <li key={group.id}>
            <button type="button" className="repl-result" onClick={() => choose(product, group.variants, serverNow)}>
              <ProductIdentity product={product} name={group.family?.name ?? product.name}>
                <small>{group.family ? 'Elegir variante' : formatMoney(currentProductPrice(product, serverNow), restaurant.currencyCode, restaurant.locale)}
                  {!product.available && ' · Sin disponibilidad hoy'}</small>
              </ProductIdentity>
              <Plus size={19} aria-hidden />
            </button>
          </li>
        })}</ul>
        {catalog.pages.hasNextPage && <button type="button" className="repl-link" disabled={catalog.pages.isFetchingNextPage}
          onClick={() => void catalog.pages.fetchNextPage()}>Ver más productos</button>}
      </>}
  </section>
}
