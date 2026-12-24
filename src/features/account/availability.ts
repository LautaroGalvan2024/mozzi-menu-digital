const channelName = 'mozzi:buyer-features'

// Pass only an invalidation signal. Every storefront must verify its own permissions.
export function notifyBuyerSettings(slug: string) {
  if (typeof BroadcastChannel === 'undefined') return
  const channel = new BroadcastChannel(channelName)
  channel.postMessage(slug)
  channel.close()
}

export function watchBuyerSettings(slug: string, refresh: () => void) {
  if (typeof BroadcastChannel === 'undefined') return
  const channel = new BroadcastChannel(channelName)
  channel.onmessage = event => {
    if (event.data === slug) refresh()
  }
  return () => channel.close()
}
