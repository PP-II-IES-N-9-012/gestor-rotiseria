'use client'

import { createContext, useContext } from 'react'
import type { RestaurantInfo } from '@/lib/api'
import { ALL_ADMIN_PATHS, type ResolvedRolePermissions } from '@/lib/permissions'

export type UserRole = 'admin' | 'seller' | 'cook' | 'customer'

export interface AdminUserProfile {
  id: string
  role: UserRole
  role_slug?: string
  custom_role_id?: string | null
  full_name?: string
  email?: string
  phone?: string
  is_active?: boolean
  restaurant_id: string
}

const DEFAULT_ROLE_INFO: ResolvedRolePermissions = {
  slug: 'admin',
  name: 'Administrador',
  color: '#e59324',
  badgeEmoji: '👑',
  isFullAdmin: true,
  allowedSections: [...ALL_ADMIN_PATHS],
}

/** Restaurante (tenant) del panel admin. null = modo demo general sin local. */
export const AdminRestaurantContext = createContext<RestaurantInfo | null>(null)
export const AdminSetRestaurantContext = createContext<((r: RestaurantInfo | null) => void) | null>(null)
export const AdminUserRoleContext = createContext<UserRole>('admin')
export const AdminUserProfileContext = createContext<AdminUserProfile | null>(null)
export const AdminNavHrefContext = createContext<(href: string) => string>((href) => href)
export const AdminAllowedSectionsContext = createContext<string[]>(ALL_ADMIN_PATHS)
export const AdminRoleInfoContext = createContext<ResolvedRolePermissions>(DEFAULT_ROLE_INFO)
export const AdminIsDemoContext = createContext<boolean>(false)

export function useAdminRestaurant() {
  return useContext(AdminRestaurantContext)
}

export function useSetAdminRestaurant() {
  return useContext(AdminSetRestaurantContext)
}

export function useAdminRole() {
  return useContext(AdminUserRoleContext)
}

export function useAdminUserProfile() {
  return useContext(AdminUserProfileContext)
}

export function useAdminNavHref() {
  return useContext(AdminNavHrefContext)
}

export function useAdminAllowedSections() {
  return useContext(AdminAllowedSectionsContext)
}

export function useAdminRoleInfo() {
  return useContext(AdminRoleInfoContext)
}

export function useAdminIsDemo() {
  return useContext(AdminIsDemoContext)
}
