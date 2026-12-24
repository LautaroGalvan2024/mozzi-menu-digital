import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type PropsWithChildren } from 'react'
import { commerceStorageKey } from '../../lib/commerce-channel'
import { env } from '../../lib/env'
import { fetchReplenishmentEnabled, fetchStoreAccountEnabled } from '../public-menu/api'
import { watchBuyerSettings } from './availability'
import type { CustomerSession } from './client'

export const accountKey = (slug: string) => ['store-account-enabled', slug] as const

const listKey = (slug: string) => ['store-replenishment-enabled', slug] as const

interface StoreAccount {
  listEnabled: boolean
  listChecking: boolean
  listFailed: boolean
  retryList: () => void
  slug: string
  enabled: boolean
  checking: boolean
  restoring: boolean
  restoreFailed: boolean
  retryRestore: () => void
  expired: boolean
  session: CustomerSession | null
  establish: (value: CustomerSession) => void
  signOut: () => void
  onError: (error: unknown) => void
}
const AccountContext = createContext<StoreAccount | null>(null)
export function useStoreAccount() {
  return useContext(AccountContext)
}

function readToken(key: string) {
  try {
    const saved = sessionStorage.getItem(key)
    if (!saved) return null
    const { sessionToken, expiresAt } = JSON.parse(saved)
    if (typeof sessionToken === 'string' && typeof expiresAt === 'string' && Number.isFinite(Date.parse(expiresAt))) {
      return { sessionToken, expiresAt }
    }
  } catch { /* The account still works in memory. */ }
  return null
}

export function StoreAccountProvider({ slug, children }: PropsWithChildren<{ slug: string }>) {
  const cache = useQueryClient()
  const storageKey = commerceStorageKey('account-v1', slug, 'store')
  const [saved, setSaved] = useState(() => readToken(storageKey))
  const [session, setSession] = useState<CustomerSession | null>(null)
  const [meFailed, setMeFailed] = useState(false)
  const [expired, setExpired] = useState(false)
  const flag = useQuery({
    queryKey: accountKey(slug),
    enabled: Boolean(slug) && env.isSupabaseConfigured,
    retry: false,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: true,
    refetchInterval: 60_000,
    queryFn: () => fetchStoreAccountEnabled(slug),
  })
  // A transient refresh error must not silently switch an active checkout to guest.
  // The server rechecks this flag and the session in the order transaction.
  const enabled = flag.data === true && (!flag.isError || !!session)
  const list = useQuery({
    queryKey: listKey(slug),
    enabled,
    retry: false,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: true,
    refetchInterval: 30_000,
    queryFn: () => fetchReplenishmentEnabled(slug),
  })
  const listEnabled = enabled && list.data === true
  const clear = useCallback((timedOut: boolean) => {
    try { sessionStorage.removeItem(storageKey) } catch { /* In-memory session only. */ }
    setSaved(null)
    setMeFailed(false)
    setSession(null)
    setExpired(timedOut)
  }, [storageKey])
  const establish = useCallback((next: CustomerSession) => {
    const { sessionToken, expiresAt } = next
    try { sessionStorage.setItem(storageKey, JSON.stringify({ sessionToken, expiresAt })) } catch { /* In-memory session only. */ }
    setExpired(false)
    setSaved(null)
    setMeFailed(false)
    setSession(next)
  }, [storageKey])
  const refresh = flag.refetch
  const restoreFailed = !!saved && (flag.isError || meFailed)
  const retryRestore = useCallback(() => {
    setMeFailed(false)
    if (flag.isError) void refresh()
  }, [flag.isError, refresh])
  const onError = useCallback((error: unknown) => {
    if (!(error instanceof Error) || !('code' in error)) return
    if (error.code === 'STORE_LIST_DISABLED' || error.code === 'STORE_ACCOUNT_DISABLED') {
      void cache.cancelQueries({ queryKey: listKey(slug) })
      cache.setQueryData(listKey(slug), false)
    }
    if (error.code === 'STORE_SESSION_INVALID') clear(true)
    if (error.code === 'STORE_ACCOUNT_DISABLED') {
      clear(false)
      void refresh()
    }
  }, [cache, clear, refresh, slug])
  const signOut = useCallback(() => {
    clear(false)
    if (session) void import('./client').then(({ accountCall, successSchema }) =>
      accountCall(slug, { action: 'logout' }, successSchema, session.sessionToken),
    ).catch(() => {})
  }, [clear, session, slug])

  useEffect(() => {
    if (flag.data === false) {
      clear(false)
      cache.removeQueries({ queryKey: listKey(slug) })
    }
  }, [cache, clear, flag.data, slug])
  useEffect(() => {
    if (!enabled || !saved || restoreFailed) return
    if (Date.parse(saved.expiresAt) <= Date.now()) { clear(true); return }
    let active = true
    void import('./client').then(({ accountCall, identitySchema }) =>
      accountCall(slug, { action: 'me' }, identitySchema, saved.sessionToken),
    ).then(({ profile }) => {
      if (active) establish({ ...saved, profile })
    }).catch(failure => {
      if (!active) return
      if (failure?.code === 'STORE_ACCOUNT_DISABLED' || failure?.code === 'STORE_SESSION_INVALID') onError(failure)
      else setMeFailed(true)
    })
    return () => { active = false }
  }, [clear, enabled, establish, onError, restoreFailed, saved, slug])
  useEffect(() => {
    if (!session) return
    const expires = Date.parse(session.expiresAt)
    let timer: ReturnType<typeof setTimeout>
    function check() {
      const left = expires - Date.now()
      if (left <= 0) clear(true)
      else timer = setTimeout(check, Math.min(left, 2_000_000_000))
    }
    check()
    return () => clearTimeout(timer)
  }, [session, clear])

  useEffect(() => watchBuyerSettings(slug, () => {
    void cache.invalidateQueries({ queryKey: accountKey(slug) })
    void cache.invalidateQueries({ queryKey: listKey(slug) })
  }), [cache, slug])

  const listChecking = enabled && list.isPending
  const listFailed = enabled && list.isError && list.data === undefined
  const retryList = list.refetch
  const value = useMemo<StoreAccount>(() => ({
    listEnabled, listChecking, listFailed, retryList,
    slug, enabled, checking: flag.isLoading, restoring: !!saved && !restoreFailed && (enabled || flag.isLoading),
    restoreFailed, retryRestore,
    session: enabled ? session : null, expired, establish, onError, signOut,
  }), [listEnabled, listChecking, listFailed, retryList, slug, enabled, flag.isLoading, restoreFailed, retryRestore, saved, session, expired, establish, onError, signOut])
  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>
}
