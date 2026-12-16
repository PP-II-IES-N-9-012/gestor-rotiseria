'use client'

import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { getRestaurant, mergeBranding, invalidateCache, type RestaurantInfo } from '@/lib/api'
import { getClientTenant, tenantPath } from '@/lib/tenant'
import { isLocalOnlyRestaurantId, subscribeToStoreRealtime } from '@/lib/realtime'
import { supabase } from '@/lib/supabase'

let tenantChannelSeq = 0

/**
 * Resuelve el comercio de la tienda pública en el cliente (subdominio,
 * ?negocio= o /tienda/<slug>) y expone helpers para armar links que no
 * pierdan el tenant. También sincroniza en vivo los cambios del panel de Admin.
 */
export function useStoreTenant() {
  const pathname = usePathname()
  const [tenant, setTenant] = useState<string | null>(null)
  const [restaurant, setRestaurant] = useState<RestaurantInfo | null>(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let cancelled = false
    const slug = getClientTenant()
    setTenant(slug)

    const load = async (): Promise<RestaurantInfo | null> => {
      const target = slug || 'don-carlos'
      const r = await getRestaurant(target)
      if (cancelled) return null
      const merged = r ? mergeBranding(r) : null
      setRestaurant(merged)
      setReady(true)
      return merged
    }

    const handleBrandingUpdate = () => {
      invalidateCache('restaurant')
      invalidateCache('restaurant_strict')
      void load()
    }

    let pgChannel: ReturnType<typeof supabase.channel> | null = null
    let unsubscribeRealtime: (() => void) | null = null

    void load().then((loaded) => {
      if (cancelled || !loaded?.id) return

      unsubscribeRealtime = subscribeToStoreRealtime(loaded.id, (evt) => {
        if (evt.type === 'store_config_update') {
          handleBrandingUpdate()
        }
      })

      if (!isLocalOnlyRestaurantId(loaded.id)) {
        const channelName = `store-tenant-sync-${loaded.id}-${++tenantChannelSeq}-${Math.random().toString(36).slice(2, 8)}`
        pgChannel = supabase
          .channel(channelName)
          .on(
            'postgres_changes',
            {
              event: '*',
              schema: 'public',
              table: 'restaurants',
              filter: `id=eq.${loaded.id}`
            },
            () => handleBrandingUpdate()
          )
          .subscribe()
      }
    })

    window.addEventListener('comandapp-branding-updated', handleBrandingUpdate)
    window.addEventListener('storage', handleBrandingUpdate)

    return () => {
      cancelled = true
      window.removeEventListener('comandapp-branding-updated', handleBrandingUpdate)
      window.removeEventListener('storage', handleBrandingUpdate)
      if (unsubscribeRealtime) unsubscribeRealtime()
      if (pgChannel) {
        supabase.removeChannel(pgChannel).catch(() => {})
      }
    }
  }, [pathname])

  return {
    tenant,
    restaurant,
    ready,
    /** Path de la tienda del comercio actual (sin tenant -> tienda general). */
    storePath: tenant ? tenantPath('/tienda', tenant) : '/tienda',
    href: (path: string) => tenantPath(path, tenant)
  }
}
