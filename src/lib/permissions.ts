export type BaseUserRole = 'admin' | 'seller' | 'cook' | 'customer'

export interface AdminSectionDefinition {
  href: string
  key: 'gerencia' | 'pos' | 'cocina' | 'productos' | 'inventario' | 'empleados' | 'configuracion'
  name: string
  shortName: string
  description: string
  isFooterSetting?: boolean
}

export const ADMIN_SECTIONS: AdminSectionDefinition[] = [
  {
    href: '/admin',
    key: 'gerencia',
    name: 'Gerencia (KPIs)',
    shortName: 'Gerencia',
    description: 'Métricas de ventas, ticket promedio, gráficos e historial de órdenes',
  },
  {
    href: '/admin/pos',
    key: 'pos',
    name: 'Punto de Venta',
    shortName: 'Punto de Venta',
    description: 'Cobro ágil en mostrador y carga de pedidos telefónicos',
  },
  {
    href: '/admin/cocina',
    key: 'cocina',
    name: 'Cocina en Vivo',
    shortName: 'Cocina (KDS)',
    description: 'Comandera en tiempo real para preparar y despachar pedidos',
  },
  {
    href: '/admin/productos',
    key: 'productos',
    name: 'Catálogo & Recetas',
    shortName: 'Catálogo',
    description: 'Alta, edición, precios, fotos, etiquetas y recetas de platos',
  },
  {
    href: '/admin/inventario',
    key: 'inventario',
    name: 'Inventario',
    shortName: 'Inventario',
    description: 'Control de stock de insumos, alertas críticas y reposición',
  },
  {
    href: '/admin/empleados',
    key: 'empleados',
    name: 'Equipo & Roles',
    shortName: 'Equipo & Roles',
    description: 'Alta de empleados del local y permisos de acceso por cada rol',
  },
  {
    href: '/admin/configuracion',
    key: 'configuracion',
    name: 'Personalización & Ajustes',
    shortName: 'Ajustes',
    description: 'Colores, logos, horarios automáticos, medios de pago y datos del local',
    isFooterSetting: true,
  },
]

export const ALL_ADMIN_PATHS: string[] = ADMIN_SECTIONS.map((s) => s.href)

export const ROLE_COLOR_PRESETS = [
  { name: 'Ámbar', value: '#e59324' },
  { name: 'Fuego Cocina', value: '#f97316' },
  { name: 'Azul Ventas', value: '#3b82f6' },
  { name: 'Esmeralda', value: '#10b981' },
  { name: 'Violeta Encargado', value: '#a855f7' },
  { name: 'Carmesí', value: '#e11d48' },
  { name: 'Turquesa', value: '#06b6d4' },
]

export interface RestaurantRole {
  id: string
  restaurant_id: string
  slug: string
  name: string
  description?: string
  color: string
  allowed_sections: string[]
  is_system: boolean
  created_at?: string
  updated_at?: string
}

export interface EmployeeProfile {
  id: string
  restaurant_id: string
  full_name: string
  email?: string
  phone?: string
  role: BaseUserRole
  role_slug: string
  custom_role_id?: string | null
  is_active: boolean
  created_at?: string
}

export interface ResolvedRolePermissions {
  slug: string
  name: string
  color: string
  badgeEmoji: string
  isFullAdmin: boolean
  allowedSections: string[]
}

export function slugifyRoleName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
}

/**
 * Convierte un slug de rol (de sistema o personalizado) en un valor válido
 * del enum PostgreSQL `public.user_role` para mantener compatibilidad total.
 */
export function toBaseUserRole(roleSlug: string): 'admin' | 'seller' | 'cook' {
  if (roleSlug === 'admin') return 'admin'
  if (roleSlug === 'cook') return 'cook'
  return 'seller'
}

export function getRoleEmoji(slug: string): string {
  if (slug === 'admin') return '👑'
  if (slug === 'cook') return '👨‍🍳'
  if (slug === 'seller') return '💳'
  return '🛡️'
}

export function normalizeAllowedSections(sections?: string[] | null): string[] {
  if (!Array.isArray(sections)) return []
  const validSet = new Set(ALL_ADMIN_PATHS)
  const seen = new Set<string>()
  const ordered: string[] = []
  for (const canonical of ALL_ADMIN_PATHS) {
    if (sections.includes(canonical) && validSet.has(canonical) && !seen.has(canonical)) {
      seen.add(canonical)
      ordered.push(canonical)
    }
  }
  return ordered
}

export function getDefaultSystemRoles(restaurantId: string): RestaurantRole[] {
  return [
    {
      id: `sys-admin-${restaurantId}`,
      restaurant_id: restaurantId,
      slug: 'admin',
      name: 'Administrador',
      description: 'Control total del restaurante, finanzas, equipo, menú y configuración.',
      color: '#e59324',
      allowed_sections: [...ALL_ADMIN_PATHS],
      is_system: true,
    },
    {
      id: `sys-seller-${restaurantId}`,
      restaurant_id: restaurantId,
      slug: 'seller',
      name: 'Ventas / POS',
      description: 'Atención en mostrador, cobro rápido y seguimiento de cocina.',
      color: '#3b82f6',
      allowed_sections: ['/admin/pos', '/admin/cocina'],
      is_system: true,
    },
    {
      id: `sys-cook-${restaurantId}`,
      restaurant_id: restaurantId,
      slug: 'cook',
      name: 'Cocinero',
      description: 'Preparación y despacho de comandas en tiempo real.',
      color: '#f97316',
      allowed_sections: ['/admin/cocina'],
      is_system: true,
    },
  ]
}

/**
 * Combina los roles guardados en base de datos con los roles base del sistema,
 * garantizando que `admin` conserve siempre acceso a todas las secciones.
 */
export function mergeRolesWithDefaults(
  restaurantId: string,
  dbRoles?: RestaurantRole[] | null
): RestaurantRole[] {
  const defaults = getDefaultSystemRoles(restaurantId)
  const incoming = Array.isArray(dbRoles) ? dbRoles : []
  const bySlug = new Map<string, RestaurantRole>()

  for (const r of incoming) {
    if (!r || !r.slug) continue
    const slug = r.slug.trim().toLowerCase()
    bySlug.set(slug, {
      ...r,
      slug,
      allowed_sections:
        slug === 'admin' ? [...ALL_ADMIN_PATHS] : normalizeAllowedSections(r.allowed_sections),
      is_system: slug === 'admin' || slug === 'seller' || slug === 'cook' ? true : Boolean(r.is_system),
    })
  }

  const merged: RestaurantRole[] = []
  for (const sys of defaults) {
    const existing = bySlug.get(sys.slug)
    if (existing) {
      merged.push({
        ...sys,
        ...existing,
        allowed_sections:
          sys.slug === 'admin' ? [...ALL_ADMIN_PATHS] : existing.allowed_sections,
        is_system: true,
      })
      bySlug.delete(sys.slug)
    } else {
      merged.push(sys)
    }
  }

  // Añadir roles personalizados creados por el administrador del local
  for (const custom of bySlug.values()) {
    merged.push(custom)
  }

  return merged
}

export function resolveRolePermissions(
  profile: {
    role?: BaseUserRole | string | null
    role_slug?: string | null
    custom_role_id?: string | null
  } | null,
  roles: RestaurantRole[]
): ResolvedRolePermissions {
  const effectiveSlug = (profile?.role_slug || profile?.role || 'admin').toString().toLowerCase()

  if (profile?.role === 'customer' || effectiveSlug === 'customer') {
    return {
      slug: 'customer',
      name: 'Cliente',
      color: '#8c6f59',
      badgeEmoji: '🛍️',
      isFullAdmin: false,
      allowedSections: [],
    }
  }

  // El rol 'admin' siempre conserva acceso total para evitar bloqueos accidentales
  if (profile?.role === 'admin' || effectiveSlug === 'admin') {
    const adminRole = roles.find((r) => r.slug === 'admin')
    return {
      slug: 'admin',
      name: adminRole?.name || 'Administrador',
      color: adminRole?.color || '#e59324',
      badgeEmoji: '👑',
      isFullAdmin: true,
      allowedSections: [...ALL_ADMIN_PATHS],
    }
  }

  // Buscar primero por custom_role_id y luego por slug
  const matched =
    (profile?.custom_role_id
      ? roles.find((r) => r.id === profile.custom_role_id)
      : undefined) ||
    roles.find((r) => r.slug === effectiveSlug) ||
    roles.find((r) => r.slug === (profile?.role || '').toString().toLowerCase())

  if (matched) {
    return {
      slug: matched.slug,
      name: matched.name,
      color: matched.color || '#3b82f6',
      badgeEmoji: getRoleEmoji(matched.slug),
      isFullAdmin: false,
      allowedSections: normalizeAllowedSections(matched.allowed_sections),
    }
  }

  // Fallback seguro si no se encontró coincidencia
  const fallbackSections =
    effectiveSlug === 'cook' ? ['/admin/cocina'] : ['/admin/pos', '/admin/cocina']

  return {
    slug: effectiveSlug,
    name: effectiveSlug === 'cook' ? 'Cocinero' : 'Ventas / POS',
    color: effectiveSlug === 'cook' ? '#f97316' : '#3b82f6',
    badgeEmoji: getRoleEmoji(effectiveSlug),
    isFullAdmin: false,
    allowedSections: fallbackSections,
  }
}

export function normalizeAdminPathname(pathname: string): string {
  const clean = (pathname || '').split('?')[0].replace(/\/+$/, '')
  return clean || '/'
}

export function isPathAllowed(pathname: string, allowedSections: string[]): boolean {
  const current = normalizeAdminPathname(pathname)
  if (!current.startsWith('/admin')) return true

  for (const allowed of allowedSections) {
    const target = normalizeAdminPathname(allowed)
    if (target === '/admin') {
      if (current === '/admin') return true
    } else if (current === target || current.startsWith(`${target}/`)) {
      return true
    }
  }
  return false
}

export function getFirstAllowedPath(allowedSections: string[]): string | null {
  const normalized = normalizeAllowedSections(allowedSections)
  if (normalized.length === 0) return null
  // Priorizar módulos operativos habituales si están permitidos
  if (normalized.includes('/admin')) return '/admin'
  return normalized[0]
}
