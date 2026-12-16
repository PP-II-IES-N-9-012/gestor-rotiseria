'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import {
  LayoutDashboard,
  ChefHat,
  Calculator,
  PackageSearch,
  Settings,
  LogOut,
  Flame,
  Loader2,
  Store,
  UtensilsCrossed,
  Users,
  Menu,
  X,
} from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useCallback, useEffect, useState } from 'react'
import {
  fetchUserProfileSafe,
  getRestaurant,
  getRestaurantRoles,
  FALLBACK_RESTAURANT,
  invalidateCache,
  isSampleRestaurantId,
  type RestaurantInfo,
} from '@/lib/api'
import { subscribeToStoreRealtime } from '@/lib/realtime'
import {
  AdminRestaurantContext,
  AdminSetRestaurantContext,
  AdminUserRoleContext,
  AdminUserProfileContext,
  AdminNavHrefContext,
  AdminAllowedSectionsContext,
  AdminRoleInfoContext,
  AdminIsDemoContext,
  type UserRole,
  type AdminUserProfile,
} from '@/lib/AdminContext'
import {
  ALL_ADMIN_PATHS,
  getFirstAllowedPath,
  isPathAllowed,
  normalizeAdminPathname,
  resolveRolePermissions,
  type ResolvedRolePermissions,
} from '@/lib/permissions'
import { buildTenantUrl, getClientTenant, matchRootDomain, tenantPath } from '@/lib/tenant'

let adminChannelSeq = 0

interface NavItem {
  name: string
  href: string
  icon: any
}

const ALL_NAVIGATION: NavItem[] = [
  { name: 'Gerencia (KPIs)', href: '/admin', icon: LayoutDashboard },
  { name: 'Punto de Venta', href: '/admin/pos', icon: Calculator },
  { name: 'Cocina en Vivo', href: '/admin/cocina', icon: ChefHat },
  { name: 'Catálogo & Recetas', href: '/admin/productos', icon: UtensilsCrossed },
  { name: 'Inventario', href: '/admin/inventario', icon: PackageSearch },
  { name: 'Equipo & Roles', href: '/admin/empleados', icon: Users },
]

const FULL_ADMIN_ROLE_INFO: ResolvedRolePermissions = {
  slug: 'admin',
  name: 'Administrador',
  color: '#e59324',
  badgeEmoji: '👑',
  isFullAdmin: true,
  allowedSections: [...ALL_ADMIN_PATHS],
}

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const router = useRouter()
  const [loading, setLoading] = useState(true)
  const [restaurant, setRestaurant] = useState<RestaurantInfo | null>(null)
  const [userRole, setUserRole] = useState<UserRole>('admin')
  const [userProfile, setUserProfile] = useState<AdminUserProfile | null>(null)
  const [roleInfo, setRoleInfo] = useState<ResolvedRolePermissions>(FULL_ADMIN_ROLE_INFO)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [isDemoSession, setIsDemoSession] = useState(false)

  // Close mobile menu whenever pathname changes
  useEffect(() => {
    setMobileMenuOpen(false)
  }, [pathname])

  useEffect(() => {
    let cancelled = false
    let demoActive = false

    // Limpiar siempre la llave antigua en localStorage que antes quedaba pegada entre sesiones reales
    try {
      localStorage.removeItem('demo_auth')
    } catch {}

    const activateDemoMode = async () => {
      demoActive = true
      try {
        window.sessionStorage.setItem('comandapp_demo_mode', 'true')
        window.sessionStorage.setItem('comandapp_active_tenant', 'don-carlos')
      } catch {}
      const demoRestaurant = await getRestaurant('don-carlos')
      if (cancelled) return
      const demoRestId = demoRestaurant?.id || FALLBACK_RESTAURANT.id
      const demoRoles = await getRestaurantRoles(demoRestId)
      if (cancelled) return

      const demoProfile: AdminUserProfile = {
        id: 'demo-admin-user',
        restaurant_id: demoRestId,
        role: 'admin',
        role_slug: 'admin',
        full_name: 'Administrador Demo',
        email: 'carlos@doncarlos.com',
        is_active: true,
      }
      const resolved = resolveRolePermissions(demoProfile, demoRoles)

      setIsDemoSession(true)
      setRestaurant(demoRestaurant || FALLBACK_RESTAURANT)
      setUserRole('admin')
      setUserProfile(demoProfile)
      setRoleInfo(resolved)
      setLoading(false)
    }

    const init = async () => {
      try {
        const hostTenant = getClientTenant()
        const urlParams = new URLSearchParams(window.location.search)
        const explicitUrlDemo = urlParams.get('demo') === 'true'

        // Traspaso de sesión real cross-origin (desde el login en dominio general u otro subdominio)
        if (typeof window !== 'undefined' && window.location.hash) {
          const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''))
          const at = hashParams.get('sat') || hashParams.get('access_token')
          const rt = hashParams.get('srt') || hashParams.get('refresh_token')
          if (at && rt) {
            try {
              window.sessionStorage.removeItem('comandapp_demo_mode')
            } catch {}
            window.history.replaceState(null, '', window.location.pathname + window.location.search)
            try {
              await supabase.auth.setSession({ access_token: at, refresh_token: rt })
            } catch (e) {
              console.warn('Error syncing transferred auth session:', e)
            }
          }
        }

        // Si el usuario entró explícitamente con ?demo=true, abrir siempre el Modo Demostración (Rotisería Don Carlos)
        if (explicitUrlDemo) {
          await activateDemoMode()
          return
        }

        // Prioridad absoluta a la sesión REAL de Supabase
        const timeoutPromise = new Promise<{ data: { session: null } }>((resolve) =>
          setTimeout(() => resolve({ data: { session: null } }), 6000)
        )
        const {
          data: { session },
        } = await Promise.race([supabase.auth.getSession(), timeoutPromise])
        if (cancelled) return

        if (session) {
          try {
            window.sessionStorage.removeItem('comandapp_demo_mode')
          } catch {}
          setIsDemoSession(false)

          // El local, estado y rol del usuario salen estrictamente de su perfil en Supabase
          const profile = await fetchUserProfileSafe(session.user.id, session.user.email)
          if (cancelled) return

          if (profile?.restaurant_id) {
            if (profile.is_active === false) {
              await supabase.auth.signOut()
              if (!cancelled) router.replace('/login?error=cuenta-desactivada')
              return
            }

            const role: UserRole = (profile.role as UserRole) || 'admin'
            setUserRole(role)
            setUserProfile({
              id: profile.id || session.user.id,
              restaurant_id: profile.restaurant_id,
              role,
              role_slug: profile.role_slug,
              custom_role_id: profile.custom_role_id,
              full_name: profile.full_name,
              email: profile.email,
              phone: profile.phone,
              is_active: profile.is_active,
            })

            // Si es un cliente común, no debe entrar al panel administrativo
            if (role === 'customer') {
              router.push('/tienda')
              return
            }

            const [own, roles] = await Promise.all([
              getRestaurant(profile.restaurant_id),
              getRestaurantRoles(profile.restaurant_id),
            ])
            if (cancelled) return

            const resolved = resolveRolePermissions(profile, roles)
            const firstAllowed = getFirstAllowedPath(resolved.allowedSections)

            if (!firstAllowed) {
              await supabase.auth.signOut()
              if (!cancelled) router.replace('/login?error=sin-permisos')
              return
            }

            setRoleInfo(resolved)

            const ownSlug = own.subdomain.toLowerCase()
            const currentPath = normalizeAdminPathname(window.location.pathname)
            const targetPath = isPathAllowed(currentPath, resolved.allowedSections)
              ? currentPath
              : firstAllowed

            try {
              window.sessionStorage.setItem('comandapp_active_tenant', ownSlug)
            } catch {}

            // Si estamos en dominio raíz con soporte de subdominios propios (comandapp.com / localhost), redirigir al subdominio del local
            if (matchRootDomain(window.location.host)) {
              if (!hostTenant || ownSlug !== hostTenant) {
                const target = buildTenantUrl(own.subdomain, targetPath)
                const transferHash = new URLSearchParams({
                  sat: session.access_token,
                  srt: session.refresh_token,
                })
                window.location.href = `${target}#${transferHash.toString()}`
                return
              }
            } else {
              // En hosts sin subdominios (ej: *.vercel.app), sincronizar ?negocio= en la URL sin recargar
              if (hostTenant !== ownSlug) {
                const updatedUrl = tenantPath(window.location.pathname, own.subdomain)
                window.history.replaceState(null, '', updatedUrl)
              }
            }

            setRestaurant(own)
            setLoading(false)
            return
          }
        }

        // Solo si NO hay sesión real activa, permitir continuar una sesión de demostración en la pestaña actual
        let storedDemo = false
        try {
          storedDemo = window.sessionStorage.getItem('comandapp_demo_mode') === 'true'
        } catch {}

        if (storedDemo) {
          await activateDemoMode()
          return
        }

        router.push('/login')
      } catch {
        if (!cancelled) router.push('/login')
      }
    }

    init()

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT' && !demoActive) {
        router.push('/login')
      }
    })

    return () => {
      cancelled = true
      subscription.unsubscribe()
    }
  }, [router])

  const adminNavHref = useCallback(
    (href: string) =>
      isDemoSession ? `${href}?demo=true` : tenantPath(href, restaurant?.subdomain || null),
    [isDemoSession, restaurant?.subdomain]
  )

  // Sincronización en tiempo real del restaurante, roles y estado del empleado
  useEffect(() => {
    if (!restaurant?.id) return
    let active = true

    const refreshRestaurant = async () => {
      invalidateCache('restaurant')
      invalidateCache('restaurant_strict')
      const fresh = await getRestaurant(restaurant.id)
      if (active && fresh) setRestaurant(fresh)
    }

    const refreshPermissions = async () => {
      invalidateCache(`restaurant_roles:${restaurant.id}`)
      invalidateCache(`restaurant_employees:${restaurant.id}`)

      if (isSampleRestaurantId(restaurant.id) || isDemoSession) {
        const freshRoles = await getRestaurantRoles(restaurant.id)
        if (!active || !userProfile) return
        setRoleInfo(resolveRolePermissions(userProfile, freshRoles))
        return
      }

      if (!userProfile?.id) return
      const [freshProfile, freshRoles] = await Promise.all([
        fetchUserProfileSafe(userProfile.id, userProfile.email),
        getRestaurantRoles(restaurant.id),
      ])
      if (!active) return

      // Si el empleado fue eliminado o desactivado en vivo por el administrador, cerrar sesión
      if (!freshProfile || freshProfile.is_active === false) {
        await supabase.auth.signOut()
        router.replace('/login?error=cuenta-desactivada')
        return
      }

      const nextRole = (freshProfile.role as UserRole) || 'seller'
      setUserRole(nextRole)
      setUserProfile({
        id: freshProfile.id,
        restaurant_id: freshProfile.restaurant_id,
        role: nextRole,
        role_slug: freshProfile.role_slug,
        custom_role_id: freshProfile.custom_role_id,
        full_name: freshProfile.full_name,
        email: freshProfile.email,
        phone: freshProfile.phone,
        is_active: freshProfile.is_active,
      })

      const resolved = resolveRolePermissions(freshProfile, freshRoles)
      if (resolved.allowedSections.length === 0) {
        await supabase.auth.signOut()
        router.replace('/login?error=sin-permisos')
        return
      }
      setRoleInfo(resolved)
    }

    const unsubscribeRealtime = subscribeToStoreRealtime(restaurant.id, (evt) => {
      if (evt.type === 'store_config_update') {
        void refreshRestaurant()
      } else if (evt.type === 'roles_update' || evt.type === 'employees_update') {
        void refreshPermissions()
      }
    })

    if (isSampleRestaurantId(restaurant.id) || isDemoSession) {
      return () => {
        active = false
        unsubscribeRealtime()
      }
    }

    const channelName = `admin-sync-${restaurant.id}-${++adminChannelSeq}-${Math.random().toString(36).slice(2, 6)}`
    const channel = supabase
      .channel(channelName)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'restaurants', filter: `id=eq.${restaurant.id}` },
        () => {
          void refreshRestaurant()
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'restaurant_roles', filter: `restaurant_id=eq.${restaurant.id}` },
        () => {
          void refreshPermissions()
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'profiles', filter: `restaurant_id=eq.${restaurant.id}` },
        () => {
          void refreshPermissions()
        }
      )
      .subscribe()

    return () => {
      active = false
      unsubscribeRealtime()
      supabase.removeChannel(channel).catch(() => {})
    }
  }, [restaurant?.id, userProfile?.id, userProfile?.email, isDemoSession, router])

  // Route Guard Dinámico: verifica en tiempo real que la ruta actual esté habilitada en los permisos del rol
  useEffect(() => {
    if (loading) return

    if (userRole === 'customer') {
      router.replace(tenantPath('/tienda', restaurant?.subdomain || null))
      return
    }

    const allowed = roleInfo.allowedSections
    if (!isPathAllowed(pathname, allowed)) {
      const firstAllowed = getFirstAllowedPath(allowed)
      if (firstAllowed) {
        router.replace(adminNavHref(firstAllowed))
      } else {
        router.replace('/login?error=sin-permisos')
      }
    }
  }, [pathname, userRole, roleInfo.allowedSections, loading, router, adminNavHref, restaurant?.subdomain])

  const handleLogout = async () => {
    try {
      localStorage.removeItem('demo_auth')
      window.sessionStorage.removeItem('comandapp_demo_mode')
      window.sessionStorage.removeItem('comandapp_active_tenant')
    } catch {}
    await supabase.auth.signOut()
    router.push('/login')
  }

  const storeHref = isDemoSession
    ? '/tienda'
    : restaurant
      ? tenantPath('/tienda', restaurant.subdomain)
      : '/tienda'

  if (loading) {
    return (
      <div className="flex h-screen bg-[color:var(--store-subtle-bg)] items-center justify-center">
        <Loader2 className="w-10 h-10 animate-spin text-[color:var(--brand-primary)]" />
      </div>
    )
  }

  const primaryColor = restaurant?.primary_color || '#e59324'
  const secondaryColor = restaurant?.secondary_color || '#d34e2c'
  const themeClass = restaurant?.theme_style ? `theme-${restaurant.theme_style}` : 'theme-rustic'
  const fontClass = `font-style-${restaurant?.font_style || 'serif'}`

  const visibleNavigation = ALL_NAVIGATION.filter((item) =>
    roleInfo.allowedSections.includes(item.href)
  )
  const canAccessConfig = roleInfo.allowedSections.includes('/admin/configuracion')
  const badgeColor = roleInfo.slug === 'admin' ? primaryColor : roleInfo.color

  return (
    <AdminRestaurantContext.Provider value={restaurant}>
      <AdminSetRestaurantContext.Provider value={setRestaurant}>
        <AdminUserRoleContext.Provider value={userRole}>
          <AdminUserProfileContext.Provider value={userProfile}>
            <AdminNavHrefContext.Provider value={adminNavHref}>
              <AdminAllowedSectionsContext.Provider value={roleInfo.allowedSections}>
                <AdminRoleInfoContext.Provider value={roleInfo}>
                  <AdminIsDemoContext.Provider value={isDemoSession}>
                    <div
                      className={`flex h-screen text-[#fcf9f5] overflow-hidden ${themeClass} ${fontClass}`}
                      style={
                        {
                          '--brand-primary': primaryColor,
                          '--brand-secondary': secondaryColor,
                          '--color-primary': primaryColor,
                          '--color-secondary': secondaryColor,
                          '--primary': primaryColor,
                          backgroundColor: 'var(--store-bg, #151210)',
                        } as React.CSSProperties
                      }
                    >
                      {/* Desktop Sidebar */}
                      <aside
                        className="w-64 border-r flex flex-col justify-between hidden md:flex transition-colors shrink-0 no-print"
                        style={{
                          backgroundColor: 'var(--store-header-bg, #1b1511)',
                          borderColor: `${primaryColor}20`,
                        }}
                      >
                        <div>
                          <div
                            className="min-h-[6.5rem] py-3 flex items-center px-6 border-b transition-colors"
                            style={{ borderColor: `${primaryColor}20` }}
                          >
                            <Link href={storeHref} className="flex items-center space-x-3.5 group">
                              {restaurant?.logo_url ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={restaurant.logo_url}
                                  alt={restaurant.name}
                                  className="w-14 h-14 object-cover rounded-2xl bg-black/40 p-1 border shadow-md group-hover:scale-105 transition-transform shrink-0"
                                  style={{ borderColor: `${primaryColor}50` }}
                                />
                              ) : (
                                <div
                                  className="p-2.5 rounded-2xl group-hover:rotate-6 transition-transform shadow-md text-white shrink-0"
                                  style={{
                                    background: `linear-gradient(135deg, ${primaryColor}, ${secondaryColor})`,
                                    boxShadow: `0 4px 14px ${primaryColor}40`,
                                  }}
                                >
                                  <Flame className="w-6 h-6" />
                                </div>
                              )}
                              <div className="flex flex-col min-w-0">
                                <span className="font-rustic text-xl font-bold tracking-tight text-white">
                                  Comand<span style={{ color: primaryColor }}>App</span>
                                </span>
                                <span className="text-[10px] text-[color:var(--store-text-muted)] -mt-1 font-semibold truncate max-w-[10rem]">
                                  {restaurant?.name || 'Panel de Cocina'}
                                </span>
                                {userProfile?.full_name && (
                                  <span className="text-[10px] text-[color:var(--store-text-soft)] truncate max-w-[10rem] mt-0.5">
                                    {userProfile.full_name}
                                  </span>
                                )}
                                <span
                                  className="text-[9px] font-bold px-2 py-0.5 rounded-full mt-1 w-fit border uppercase tracking-wider truncate max-w-[10rem]"
                                  style={{
                                    backgroundColor: `${badgeColor}20`,
                                    borderColor: `${badgeColor}55`,
                                    color: badgeColor,
                                  }}
                                >
                                  {roleInfo.badgeEmoji} {roleInfo.name}
                                </span>
                              </div>
                            </Link>
                          </div>

                          <nav className="p-4 space-y-1.5">
                            <div className="text-[11px] font-semibold text-[color:var(--store-text-faint)] uppercase tracking-wider mb-3 px-3">
                              Módulos del Local
                            </div>
                            {visibleNavigation.map((item) => {
                              const currentClean = normalizeAdminPathname(pathname)
                              const isActive =
                                item.href === '/admin'
                                  ? currentClean === '/admin'
                                  : currentClean === item.href ||
                                    currentClean.startsWith(`${item.href}/`)
                              return (
                                <Link
                                  key={item.name}
                                  href={adminNavHref(item.href)}
                                  className={`flex items-center px-3 py-2.5 text-sm font-medium rounded-xl transition-all duration-200 ${
                                    isActive
                                      ? 'border shadow-sm font-semibold'
                                      : 'text-[color:var(--store-text-soft)] hover:bg-white/5 hover:text-white'
                                  }`}
                                  style={
                                    isActive
                                      ? {
                                          backgroundColor: `${primaryColor}18`,
                                          color: primaryColor,
                                          borderColor: `${primaryColor}50`,
                                        }
                                      : undefined
                                  }
                                >
                                  <item.icon
                                    className="mr-3 h-4 w-4 transition-colors"
                                    style={{
                                      color: isActive
                                        ? primaryColor
                                        : 'var(--store-text-faint, #8c6f59)',
                                    }}
                                  />
                                  {item.name}
                                </Link>
                              )
                            })}

                            <div
                              className="pt-4 border-t mt-4"
                              style={{ borderColor: `${primaryColor}20` }}
                            >
                              <Link
                                href={storeHref}
                                target="_blank"
                                className="flex items-center px-3 py-2.5 text-xs text-[color:var(--store-text-muted)] hover:bg-white/5 rounded-xl transition-colors gap-2"
                                style={{ color: 'var(--store-text-soft, #c7af9a)' }}
                              >
                                <Store className="w-4 h-4" style={{ color: primaryColor }} />
                                <span>Ver Tienda Pública</span>
                              </Link>
                            </div>
                          </nav>
                        </div>

                        <div
                          className="p-4 border-t space-y-1"
                          style={{ borderColor: `${primaryColor}20` }}
                        >
                          {canAccessConfig && (
                            <Link
                              href={adminNavHref('/admin/configuracion')}
                              className={`flex w-full items-center px-3 py-2 text-xs font-medium rounded-xl transition-all ${
                                normalizeAdminPathname(pathname) === '/admin/configuracion'
                                  ? 'border shadow-sm font-semibold'
                                  : 'text-[color:var(--store-text-soft)] hover:bg-white/5 hover:text-white'
                              }`}
                              style={
                                normalizeAdminPathname(pathname) === '/admin/configuracion'
                                  ? {
                                      backgroundColor: `${primaryColor}18`,
                                      color: primaryColor,
                                      borderColor: `${primaryColor}50`,
                                    }
                                  : undefined
                              }
                            >
                              <Settings
                                className="mr-3 h-4 w-4"
                                style={{
                                  color:
                                    normalizeAdminPathname(pathname) === '/admin/configuracion'
                                      ? primaryColor
                                      : 'var(--store-text-faint, #8c6f59)',
                                }}
                              />
                              Personalización & Ajustes
                            </Link>
                          )}
                          <button
                            onClick={handleLogout}
                            className="flex w-full items-center px-3 py-2 text-xs font-medium rounded-xl text-[color:var(--store-text-faint)] hover:bg-red-500/10 hover:text-red-400 transition-all"
                          >
                            <LogOut className="mr-3 h-4 w-4" />
                            Cerrar Sesión
                          </button>
                        </div>
                      </aside>

                      {/* Main Content & Mobile Header */}
                      <main className="flex-1 flex flex-col overflow-hidden relative print:overflow-visible">
                        <header
                          className="h-16 border-b flex items-center justify-between px-4 sm:px-6 md:hidden z-30 shrink-0 no-print"
                          style={{
                            backgroundColor: 'var(--store-header-bg, #1b1511)',
                            borderColor: `${primaryColor}20`,
                          }}
                        >
                          <div className="flex items-center space-x-3">
                            <button
                              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
                              className="p-2 rounded-xl border border-[color:var(--store-border)] hover:bg-white/10 text-white"
                              aria-label="Abrir menú"
                            >
                              {mobileMenuOpen ? (
                                <X className="w-5 h-5" />
                              ) : (
                                <Menu className="w-5 h-5" />
                              )}
                            </button>
                            <Link href={storeHref} className="flex items-center space-x-2">
                              <Flame className="w-5 h-5" style={{ color: primaryColor }} />
                              <span className="font-rustic text-lg font-bold tracking-tight text-white">
                                Comand<span style={{ color: primaryColor }}>App</span>
                              </span>
                            </Link>
                          </div>

                          <div className="flex items-center gap-2">
                            <Link
                              href={storeHref}
                              target="_blank"
                              className="p-2 rounded-xl text-xs hover:bg-white/10 text-[color:var(--store-text-muted)] hover:text-white"
                              title="Ver Tienda"
                            >
                              <Store className="w-4 h-4" />
                            </Link>
                            <button
                              onClick={handleLogout}
                              className="text-xs px-2.5 py-1.5 rounded-lg text-red-400 hover:bg-red-500/10 transition-colors font-medium"
                            >
                              Salir
                            </button>
                          </div>
                        </header>

                        {/* Mobile Navigation Drawer Overlay */}
                        {mobileMenuOpen && (
                          <div
                            className="fixed inset-0 top-16 z-40 bg-black/80 backdrop-blur-md md:hidden animate-in fade-in flex flex-col justify-between p-6 overflow-y-auto no-print"
                            onClick={() => setMobileMenuOpen(false)}
                          >
                            <div className="space-y-4" onClick={(e) => e.stopPropagation()}>
                              <div className="flex items-center justify-between gap-2 mb-2">
                                <div className="text-xs font-bold text-[color:var(--store-text-muted)] uppercase tracking-wider">
                                  Navegación de {restaurant?.name || 'ComandApp'}
                                </div>
                                <span
                                  className="text-[10px] font-bold px-2.5 py-0.5 rounded-full border uppercase tracking-wider"
                                  style={{
                                    backgroundColor: `${badgeColor}20`,
                                    borderColor: `${badgeColor}55`,
                                    color: badgeColor,
                                  }}
                                >
                                  {roleInfo.badgeEmoji} {roleInfo.name}
                                </span>
                              </div>

                              <div className="space-y-2">
                                {visibleNavigation.map((item) => {
                                  const currentClean = normalizeAdminPathname(pathname)
                                  const isActive =
                                    item.href === '/admin'
                                      ? currentClean === '/admin'
                                      : currentClean === item.href ||
                                        currentClean.startsWith(`${item.href}/`)
                                  return (
                                    <Link
                                      key={item.name}
                                      href={adminNavHref(item.href)}
                                      onClick={() => setMobileMenuOpen(false)}
                                      className={`flex items-center px-4 py-3 rounded-2xl text-sm font-semibold transition-all ${
                                        isActive
                                          ? 'border shadow-md'
                                          : 'text-[color:var(--store-text-soft)] hover:bg-white/5 hover:text-white'
                                      }`}
                                      style={
                                        isActive
                                          ? {
                                              backgroundColor: `${primaryColor}20`,
                                              color: primaryColor,
                                              borderColor: `${primaryColor}50`,
                                            }
                                          : undefined
                                      }
                                    >
                                      <item.icon
                                        className="mr-3 h-5 w-5"
                                        style={{
                                          color: isActive
                                            ? primaryColor
                                            : 'var(--store-text-muted)',
                                        }}
                                      />
                                      <span>{item.name}</span>
                                    </Link>
                                  )
                                })}
                              </div>

                              {canAccessConfig && (
                                <div className="pt-4 border-t border-white/10">
                                  <Link
                                    href={adminNavHref('/admin/configuracion')}
                                    onClick={() => setMobileMenuOpen(false)}
                                    className="flex items-center px-4 py-3 rounded-2xl text-sm font-semibold text-[color:var(--store-text-soft)] hover:bg-white/5"
                                  >
                                    <Settings
                                      className="mr-3 h-5 w-5"
                                      style={{ color: primaryColor }}
                                    />
                                    <span>Personalización & Ajustes</span>
                                  </Link>
                                </div>
                              )}

                              <div className="pt-2">
                                <Link
                                  href={storeHref}
                                  target="_blank"
                                  onClick={() => setMobileMenuOpen(false)}
                                  className="flex items-center px-4 py-3 rounded-2xl text-sm font-semibold text-[color:var(--store-text-muted)] hover:bg-white/5"
                                >
                                  <Store
                                    className="mr-3 h-5 w-5"
                                    style={{ color: primaryColor }}
                                  />
                                  <span>Ver Tienda Pública</span>
                                </Link>
                              </div>
                            </div>

                            <div
                              className="pt-6 border-t border-white/10"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                onClick={handleLogout}
                                className="w-full flex items-center justify-center gap-2 py-3 rounded-2xl text-xs font-bold text-red-400 bg-red-500/10 hover:bg-red-500/20 transition-colors"
                              >
                                <LogOut className="w-4 h-4" />
                                <span>Cerrar Sesión</span>
                              </button>
                            </div>
                          </div>
                        )}

                        <div
                          className="flex-1 overflow-auto p-4 sm:p-6 md:p-8 transition-colors"
                          style={{ backgroundColor: 'var(--store-bg, #151210)' }}
                        >
                          {children}
                        </div>
                      </main>
                    </div>
                  </AdminIsDemoContext.Provider>
                </AdminRoleInfoContext.Provider>
              </AdminAllowedSectionsContext.Provider>
            </AdminNavHrefContext.Provider>
          </AdminUserProfileContext.Provider>
        </AdminUserRoleContext.Provider>
      </AdminSetRestaurantContext.Provider>
    </AdminRestaurantContext.Provider>
  )
}
