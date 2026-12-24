import { QueryClientProvider, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { Outlet, useLocation, useParams } from 'react-router'
import { CartProvider } from '../features/cart/CartProvider'
import { StoreAccountProvider } from '../features/account/StoreAccount'
import { SellerReferralBanner, SellerReferralProvider } from '../features/sellers/seller-referral'
import type { CommerceChannel } from '../lib/commerce-channel'
import { env } from '../lib/env'
import { createAppQueryClient } from './query-client'
import './commerce-theme.css'

export const commerceQueryClient = createAppQueryClient()

function PublicCatalogPreloader() {
  const client = useQueryClient()
  const { restaurantSlug } = useParams()
  const { pathname } = useLocation()
  const channel: CommerceChannel = pathname.startsWith('/t/') ? 'store' : 'menu'
  const isCatalogRoute = Boolean(
    restaurantSlug && (
      pathname === `/r/${restaurantSlug}` ||
      pathname === `/t/${restaurantSlug}` ||
      pathname.startsWith(`/t/${restaurantSlug}/producto/`)
    ),
  )

  useEffect(() => {
    if (!restaurantSlug || !isCatalogRoute || !env.isSupabaseConfigured) return
    void import('../features/public-menu/usePublicCatalog').then((catalog) => {
      const meta = client.prefetchQuery(catalog.publicCatalogMetaQueryOptions(restaurantSlug, channel))
      const products = channel === 'store'
        ? client.prefetchInfiniteQuery(catalog.publicStoreCatalogPagesQueryOptions(restaurantSlug, 'all'))
        : client.prefetchInfiniteQuery(catalog.publicCatalogPagesQueryOptions(restaurantSlug, channel))
      return Promise.all([meta, products])
    })
  }, [channel, client, isCatalogRoute, restaurantSlug])

  return null
}

export function CommerceProviders() {
  const { restaurantSlug } = useParams()
  const store = useLocation().pathname.startsWith('/t/')
  return (
    <QueryClientProvider client={commerceQueryClient}>
      <CartProvider>
        <PublicCatalogPreloader />
        <SellerReferralProvider>
          <SellerReferralBanner />
          {store && restaurantSlug
            ? <StoreAccountProvider key={restaurantSlug} slug={restaurantSlug}><Outlet /></StoreAccountProvider>
            : <Outlet />}
        </SellerReferralProvider>
      </CartProvider>
    </QueryClientProvider>
  )
}
