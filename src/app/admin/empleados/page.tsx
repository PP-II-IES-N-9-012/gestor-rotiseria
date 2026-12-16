'use client'

import { useState, useEffect, useCallback } from 'react'
import {
  Users,
  Shield,
  UserPlus,
  Plus,
  Search,
  Edit3,
  Trash2,
  Check,
  X,
  Loader2,
  Mail,
  Phone,
  Lock,
  Eye,
  EyeOff,
  Copy,
  Sparkles,
  Power,
  AlertCircle,
  CheckCircle2,
  KeyRound,
  LayoutDashboard,
  Calculator,
  ChefHat,
  UtensilsCrossed,
  PackageSearch,
  Settings,
} from 'lucide-react'
import {
  getRestaurantEmployees,
  getRestaurantRoles,
  createRestaurantEmployee,
  updateRestaurantEmployee,
  deleteRestaurantEmployee,
  saveRestaurantRole,
  deleteRestaurantRole,
  sendEmployeePasswordResetEmail,
  invalidateCache,
  isSampleRestaurantId,
} from '@/lib/api'
import {
  useAdminRestaurant,
  useAdminUserProfile,
  useAdminRoleInfo,
  useAdminIsDemo,
} from '@/lib/AdminContext'
import {
  ADMIN_SECTIONS,
  ALL_ADMIN_PATHS,
  ROLE_COLOR_PRESETS,
  getRoleEmoji,
  normalizeAllowedSections,
  resolveRolePermissions,
  type EmployeeProfile,
  type RestaurantRole,
} from '@/lib/permissions'
import { buildTenantUrl } from '@/lib/tenant'
import { subscribeToStoreRealtime } from '@/lib/realtime'
import { supabase } from '@/lib/supabase'

const SECTION_ICONS: Record<string, any> = {
  '/admin': LayoutDashboard,
  '/admin/pos': Calculator,
  '/admin/cocina': ChefHat,
  '/admin/productos': UtensilsCrossed,
  '/admin/inventario': PackageSearch,
  '/admin/empleados': Users,
  '/admin/configuracion': Settings,
}

function generateRandomPassword(): string {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789'
  let pwd = ''
  for (let i = 0; i < 8; i++) {
    pwd += chars[Math.floor(Math.random() * chars.length)]
  }
  return pwd
}

function getInitials(name?: string): string {
  if (!name) return 'EM'
  const parts = name.trim().split(/\s+/)
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

export default function AdminEmployeesAndRolesPage() {
  const restaurant = useAdminRestaurant()
  const currentUser = useAdminUserProfile()
  const currentRoleInfo = useAdminRoleInfo()
  const isDemo = useAdminIsDemo()

  const restaurantId = restaurant?.id || ''
  const primaryColor = restaurant?.primary_color || '#e59324'
  const secondaryColor = restaurant?.secondary_color || '#d34e2c'

  const [activeTab, setActiveTab] = useState<'employees' | 'roles'>('employees')
  const [employees, setEmployees] = useState<EmployeeProfile[]>([])
  const [roles, setRoles] = useState<RestaurantRole[]>([])
  const [loading, setLoading] = useState(true)

  // Filtros de empleados
  const [searchQuery, setSearchQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState('all')

  // Borradores locales de edición en el Gestor de Roles (por slug)
  const [roleDrafts, setRoleDrafts] = useState<
    Record<
      string,
      {
        name: string
        description: string
        color: string
        allowed_sections: string[]
      }
    >
  >({})
  const [savingRoleSlug, setSavingRoleSlug] = useState<string | null>(null)
  const [savedRoleSlug, setSavedRoleSlug] = useState<string | null>(null)
  const [roleGlobalError, setRoleGlobalError] = useState('')

  // Modal de Empleado (Crear / Editar)
  const [isEmpModalOpen, setIsEmpModalOpen] = useState(false)
  const [editingEmployee, setEditingEmployee] = useState<EmployeeProfile | null>(null)
  const [empName, setEmpName] = useState('')
  const [empEmail, setEmpEmail] = useState('')
  const [empPassword, setEmpPassword] = useState('')
  const [showEmpPassword, setShowEmpPassword] = useState(false)
  const [empPhone, setEmpPhone] = useState('')
  const [empRoleSlug, setEmpRoleSlug] = useState('cook')
  const [empIsActive, setEmpIsActive] = useState(true)
  const [empSaving, setEmpSaving] = useState(false)
  const [empError, setEmpError] = useState('')
  const [resetEmailSentMsg, setResetEmailSentMsg] = useState('')

  // Modal de Credenciales Creadas (listo para copiar por WhatsApp)
  const [createdCredentials, setCreatedCredentials] = useState<{
    fullName: string
    email: string
    password: string
    roleName: string
    requiresEmailConfirmation?: boolean
  } | null>(null)
  const [copiedCredentials, setCopiedCredentials] = useState(false)

  // Modal de Nuevo Rol Personalizado
  const [isRoleModalOpen, setIsRoleModalOpen] = useState(false)
  const [newRoleName, setNewRoleName] = useState('')
  const [newRoleDesc, setNewRoleDesc] = useState('')
  const [newRoleColor, setNewRoleColor] = useState('#10b981')
  const [newRoleSections, setNewRoleSections] = useState<string[]>(['/admin/cocina'])
  const [creatingRole, setCreatingRole] = useState(false)
  const [newRoleError, setNewRoleError] = useState('')

  const syncDraftsFromRoles = useCallback((loadedRoles: RestaurantRole[]) => {
    const nextDrafts: Record<
      string,
      { name: string; description: string; color: string; allowed_sections: string[] }
    > = {}
    for (const r of loadedRoles) {
      nextDrafts[r.slug] = {
        name: r.name,
        description: r.description || '',
        color: r.color || '#e59324',
        allowed_sections:
          r.slug === 'admin'
            ? [...ALL_ADMIN_PATHS]
            : normalizeAllowedSections(r.allowed_sections),
      }
    }
    setRoleDrafts(nextDrafts)
  }, [])

  const loadAll = useCallback(async () => {
    if (!restaurantId) return
    try {
      setLoading(true)
      const [loadedRoles, loadedEmployees] = await Promise.all([
        getRestaurantRoles(restaurantId),
        getRestaurantEmployees(restaurantId),
      ])
      setRoles(loadedRoles)
      syncDraftsFromRoles(loadedRoles)
      setEmployees(loadedEmployees)
    } catch (err) {
      console.error('Error loading employees & roles:', err)
    } finally {
      setLoading(false)
    }
  }, [restaurantId, syncDraftsFromRoles])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  // Suscripción en tiempo real a cambios de equipo o roles
  useEffect(() => {
    if (!restaurantId) return

    const refreshSilently = async () => {
      invalidateCache(`restaurant_roles:${restaurantId}`)
      invalidateCache(`restaurant_employees:${restaurantId}`)
      const [loadedRoles, loadedEmployees] = await Promise.all([
        getRestaurantRoles(restaurantId),
        getRestaurantEmployees(restaurantId),
      ])
      setRoles(loadedRoles)
      syncDraftsFromRoles(loadedRoles)
      setEmployees(loadedEmployees)
    }

    const unsubBroadcast = subscribeToStoreRealtime(restaurantId, (evt) => {
      if (evt.type === 'roles_update' || evt.type === 'employees_update') {
        void refreshSilently()
      }
    })

    if (isSampleRestaurantId(restaurantId) || isDemo) {
      return () => {
        unsubBroadcast()
      }
    }

    const channel = supabase
      .channel(`team-roles-page-${restaurantId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'restaurant_roles', filter: `restaurant_id=eq.${restaurantId}` },
        () => void refreshSilently()
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'profiles', filter: `restaurant_id=eq.${restaurantId}` },
        () => void refreshSilently()
      )
      .subscribe()

    return () => {
      unsubBroadcast()
      supabase.removeChannel(channel).catch(() => { })
    }
  }, [restaurantId, isDemo, syncDraftsFromRoles])

  // --- Acciones de Empleados ---

  const openCreateEmployeeModal = () => {
    setEditingEmployee(null)
    setEmpName('')
    setEmpEmail('')
    setEmpPassword(generateRandomPassword())
    setShowEmpPassword(true)
    setEmpPhone('')
    const defaultAssignable = roles.find((r) => r.slug === 'cook') || roles[0]
    setEmpRoleSlug(defaultAssignable?.slug || 'cook')
    setEmpIsActive(true)
    setEmpError('')
    setResetEmailSentMsg('')
    setIsEmpModalOpen(true)
  }

  const openEditEmployeeModal = (emp: EmployeeProfile) => {
    setEditingEmployee(emp)
    setEmpName(emp.full_name || '')
    setEmpEmail(emp.email || '')
    setEmpPassword('')
    setShowEmpPassword(false)
    setEmpPhone(emp.phone || '')
    setEmpRoleSlug(emp.role_slug || emp.role || 'cook')
    setEmpIsActive(emp.is_active !== false)
    setEmpError('')
    setResetEmailSentMsg('')
    setIsEmpModalOpen(true)
  }

  const handleEmployeeSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!restaurantId) return
    setEmpError('')
    setResetEmailSentMsg('')

    if (empName.trim().length < 2) {
      setEmpError('Ingresa el nombre y apellido del empleado.')
      return
    }

    const selectedRoleObj = roles.find((r) => r.slug === empRoleSlug)
    const customRoleId =
      selectedRoleObj && !selectedRoleObj.is_system ? selectedRoleObj.id : null

    setEmpSaving(true)
    try {
      if (!editingEmployee) {
        if (!empEmail.trim()) {
          setEmpError('Ingresa el correo electrónico con el que iniciará sesión.')
          setEmpSaving(false)
          return
        }
        if (empPassword.length < 6) {
          setEmpError('La contraseña inicial debe tener al menos 6 caracteres.')
          setEmpSaving(false)
          return
        }

        const result = await createRestaurantEmployee({
          restaurantId,
          fullName: empName.trim(),
          email: empEmail.trim().toLowerCase(),
          password: empPassword,
          phone: empPhone.trim(),
          roleSlug: empRoleSlug,
          customRoleId,
        })

        setIsEmpModalOpen(false)
        setCreatedCredentials({
          fullName: result.employee.full_name,
          email: empEmail.trim().toLowerCase(),
          password: empPassword,
          roleName: selectedRoleObj?.name || empRoleSlug,
          requiresEmailConfirmation: result.requiresEmailConfirmation,
        })
        setCopiedCredentials(false)
        await loadAll()
      } else {
        const res = await updateRestaurantEmployee({
          restaurantId,
          employeeId: editingEmployee.id,
          fullName: empName.trim(),
          phone: empPhone.trim(),
          roleSlug: empRoleSlug,
          customRoleId,
          isActive: empIsActive,
          ...(empPassword.trim().length > 0 ? { newPassword: empPassword.trim() } : {}),
        })

        if (res.passwordResetEmailSent) {
          setResetEmailSentMsg(
            'Datos guardados. Como el servidor no tiene SUPABASE_SERVICE_ROLE_KEY, se envió un correo de cambio de contraseña al empleado.'
          )
        } else {
          setIsEmpModalOpen(false)
        }
        await loadAll()
      }
    } catch (err: any) {
      setEmpError(err?.message || 'Ocurrió un error al guardar el empleado.')
    } finally {
      setEmpSaving(false)
    }
  }

  const handleToggleEmployeeActive = async (emp: EmployeeProfile) => {
    if (!restaurantId) return
    if (emp.id === currentUser?.id) {
      alert('No puedes desactivar tu propia cuenta mientras estás conectado.')
      return
    }
    try {
      await updateRestaurantEmployee({
        restaurantId,
        employeeId: emp.id,
        isActive: !emp.is_active,
      })
      setEmployees((prev) =>
        prev.map((item) =>
          item.id === emp.id ? { ...item, is_active: !emp.is_active } : item
        )
      )
    } catch (err: any) {
      alert(err?.message || 'No se pudo cambiar el estado del empleado.')
    }
  }

  const handleDeleteEmployee = async (emp: EmployeeProfile) => {
    if (!restaurantId) return
    if (emp.id === currentUser?.id) {
      alert('No puedes eliminar tu propia cuenta.')
      return
    }
    if (
      !confirm(
        `¿Estás seguro de eliminar a "${emp.full_name}" del equipo de ${restaurant?.name || 'tu local'}? Ya no podrá ingresar al panel.`
      )
    ) {
      return
    }
    try {
      await deleteRestaurantEmployee(restaurantId, emp.id)
      setEmployees((prev) => prev.filter((item) => item.id !== emp.id))
    } catch (err: any) {
      alert(err?.message || 'No se pudo eliminar al empleado.')
    }
  }

  const handleSendPasswordReset = async () => {
    if (!editingEmployee?.email) return
    setEmpError('')
    setResetEmailSentMsg('')
    try {
      await sendEmployeePasswordResetEmail(editingEmployee.email)
      setResetEmailSentMsg(
        `Se envió un enlace de restablecimiento de contraseña a ${editingEmployee.email}.`
      )
    } catch (err: any) {
      setEmpError(err?.message || 'No se pudo enviar el correo de recuperación.')
    }
  }

  const handleCopyCredentials = async () => {
    if (!createdCredentials) return
    const loginUrl =
      typeof window !== 'undefined' && restaurant?.subdomain
        ? buildTenantUrl(restaurant.subdomain, '/login')
        : '/login'
    const text = [
      `Hola ${createdCredentials.fullName}! Tus datos de acceso a ComandApp (${restaurant?.name || 'Local'}):`,
      `• Rol: ${createdCredentials.roleName}`,
      `• Ingreso: ${loginUrl}`,
      `• Correo: ${createdCredentials.email}`,
      `• Contraseña: ${createdCredentials.password}`,
    ].join('\n')

    try {
      await navigator.clipboard.writeText(text)
      setCopiedCredentials(true)
      setTimeout(() => setCopiedCredentials(false), 3500)
    } catch { }
  }

  // --- Acciones del Gestor de Roles ---

  const toggleDraftSection = (roleSlug: string, sectionHref: string) => {
    if (roleSlug === 'admin') return // Admin siempre tiene acceso completo protegido
    setRoleGlobalError('')
    setRoleDrafts((prev) => {
      const current = prev[roleSlug]
      if (!current) return prev
      const hasSection = current.allowed_sections.includes(sectionHref)
      const nextSections = hasSection
        ? current.allowed_sections.filter((s) => s !== sectionHref)
        : normalizeAllowedSections([...current.allowed_sections, sectionHref])
      return {
        ...prev,
        [roleSlug]: {
          ...current,
          allowed_sections: nextSections,
        },
      }
    })
  }

  const hasRoleChanges = (role: RestaurantRole): boolean => {
    const draft = roleDrafts[role.slug]
    if (!draft) return false
    if (role.slug === 'admin') return false
    const origSections = normalizeAllowedSections(role.allowed_sections).join('|')
    const draftSections = normalizeAllowedSections(draft.allowed_sections).join('|')
    return (
      origSections !== draftSections ||
      draft.name.trim() !== role.name.trim() ||
      draft.description.trim() !== (role.description || '').trim() ||
      draft.color !== role.color
    )
  }

  const handleSaveRoleDraft = async (role: RestaurantRole) => {
    if (!restaurantId || role.slug === 'admin') return
    const draft = roleDrafts[role.slug]
    if (!draft) return
    setRoleGlobalError('')

    if (draft.allowed_sections.length === 0) {
      setRoleGlobalError(
        `El rol "${draft.name || role.name}" debe tener al menos una sección habilitada.`
      )
      return
    }

    setSavingRoleSlug(role.slug)
    try {
      await saveRestaurantRole(restaurantId, {
        id: role.id,
        slug: role.slug,
        name: draft.name.trim() || role.name,
        description: draft.description.trim(),
        color: draft.color,
        allowed_sections: draft.allowed_sections,
        is_system: role.is_system,
      })
      await loadAll()
      setSavedRoleSlug(role.slug)
      setTimeout(() => {
        setSavedRoleSlug((curr) => (curr === role.slug ? null : curr))
      }, 3000)
    } catch (err: any) {
      setRoleGlobalError(err?.message || 'No se pudieron guardar los permisos del rol.')
    } finally {
      setSavingRoleSlug(null)
    }
  }

  const handleCreateCustomRole = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!restaurantId) return
    setNewRoleError('')

    if (newRoleName.trim().length < 2) {
      setNewRoleError('Ingresa un nombre descriptivo para el nuevo rol (ej: Encargado).')
      return
    }
    if (newRoleSections.length === 0) {
      setNewRoleError('Selecciona al menos una sección a la que podrá acceder este rol.')
      return
    }

    setCreatingRole(true)
    try {
      await saveRestaurantRole(restaurantId, {
        name: newRoleName.trim(),
        description: newRoleDesc.trim(),
        color: newRoleColor,
        allowed_sections: newRoleSections,
        is_system: false,
      })
      setIsRoleModalOpen(false)
      setNewRoleName('')
      setNewRoleDesc('')
      setNewRoleColor('#10b981')
      setNewRoleSections(['/admin/cocina'])
      await loadAll()
    } catch (err: any) {
      setNewRoleError(err?.message || 'No se pudo crear el rol personalizado.')
    } finally {
      setCreatingRole(false)
    }
  }

  const handleDeleteCustomRole = async (role: RestaurantRole) => {
    if (!restaurantId || role.is_system) return
    setRoleGlobalError('')
    if (!confirm(`¿Eliminar el rol personalizado "${role.name}"?`)) return
    try {
      await deleteRestaurantRole(restaurantId, role)
      await loadAll()
    } catch (err: any) {
      setRoleGlobalError(err?.message || 'No se pudo eliminar el rol.')
    }
  }

  // Filtrado de empleados
  const filteredEmployees = employees.filter((emp) => {
    const q = searchQuery.toLowerCase().trim()
    const matchesSearch =
      !q ||
      emp.full_name.toLowerCase().includes(q) ||
      (emp.email || '').toLowerCase().includes(q) ||
      (emp.phone || '').toLowerCase().includes(q)
    const matchesRole = roleFilter === 'all' || emp.role_slug === roleFilter
    return matchesSearch && matchesRole
  })

  const selectedModalRoleResolved = resolveRolePermissions(
    { role: empRoleSlug === 'admin' ? 'admin' : 'seller', role_slug: empRoleSlug },
    roles
  )

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-16">
      {/* Cabecera Superior */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div
            className="p-3 rounded-2xl border shrink-0 shadow-md"
            style={{
              backgroundColor: `${primaryColor}18`,
              borderColor: `${primaryColor}40`,
              color: primaryColor,
            }}
          >
            <Users className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold font-rustic text-white tracking-wide">
              Equipo de Trabajo & Gestor de Roles
            </h1>
            <p className="text-xs text-[color:var(--store-text-muted)] mt-0.5">
              Registra empleados para <strong>{restaurant?.name || 'tu local'}</strong> y decide a qué secciones del panel puede entrar cada rol.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {activeTab === 'employees' ? (
            <button
              type="button"
              onClick={openCreateEmployeeModal}
              className="btn-primary flex items-center justify-center gap-2 py-2.5 px-5 text-xs sm:text-sm font-bold rounded-xl shadow-lg"
            >
              <UserPlus className="w-4 h-4" />
              <span>Nuevo Empleado</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setNewRoleError('')
                setIsRoleModalOpen(true)
              }}
              className="btn-primary flex items-center justify-center gap-2 py-2.5 px-5 text-xs sm:text-sm font-bold rounded-xl shadow-lg"
            >
              <Plus className="w-4 h-4" />
              <span>Crear Rol Personalizado</span>
            </button>
          )}
        </div>
      </div>

      {/* Pestañas Principales: Empleados vs Gestor de Roles */}
      <div className="bg-[color:var(--store-card-bg)] border border-[color:var(--store-border)] p-1.5 rounded-2xl inline-flex flex-wrap gap-1.5 w-full sm:w-auto">
        <button
          type="button"
          onClick={() => setActiveTab('employees')}
          className={`flex-1 sm:flex-initial flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all ${activeTab === 'employees'
            ? 'text-white shadow-md'
            : 'text-[color:var(--store-text-muted)] hover:text-white hover:bg-white/5'
            }`}
          style={
            activeTab === 'employees'
              ? {
                background: `linear-gradient(135deg, ${primaryColor}, ${secondaryColor})`,
              }
              : undefined
          }
        >
          <Users className="w-4 h-4" />
          <span>Empleados ({employees.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('roles')}
          className={`flex-1 sm:flex-initial flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all ${activeTab === 'roles'
            ? 'text-white shadow-md'
            : 'text-[color:var(--store-text-muted)] hover:text-white hover:bg-white/5'
            }`}
          style={
            activeTab === 'roles'
              ? {
                background: `linear-gradient(135deg, ${primaryColor}, ${secondaryColor})`,
              }
              : undefined
          }
        >
          <Shield className="w-4 h-4" />
          <span>Gestor de Roles & Permisos ({roles.length})</span>
        </button>
      </div>

      {loading ? (
        <div className="flex h-64 items-center justify-center">
          <Loader2 className="w-8 h-8 animate-spin" style={{ color: primaryColor }} />
        </div>
      ) : activeTab === 'employees' ? (
        /* ===================================================================== */
        /* PESTAÑA 1: LISTADO Y GESTIÓN DE EMPLEADOS                             */
        /* ===================================================================== */
        <div className="space-y-5">
          {/* Tarjetas Resumen */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-[color:var(--store-card-bg)] border border-[color:var(--store-border)] rounded-2xl p-4 flex items-center justify-between">
              <div>
                <p className="text-[11px] uppercase tracking-wider text-[color:var(--store-text-muted)] font-semibold">
                  Equipo Registrado
                </p>
                <p className="text-2xl font-rustic font-bold text-white mt-0.5">
                  {employees.length}
                </p>
              </div>
              <div
                className="p-2.5 rounded-xl border"
                style={{
                  backgroundColor: `${primaryColor}15`,
                  borderColor: `${primaryColor}35`,
                  color: primaryColor,
                }}
              >
                <Users className="w-5 h-5" />
              </div>
            </div>

            <div className="bg-[color:var(--store-card-bg)] border border-[color:var(--store-border)] rounded-2xl p-4 flex items-center justify-between">
              <div>
                <p className="text-[11px] uppercase tracking-wider text-[color:var(--store-text-muted)] font-semibold">
                  Con Acceso Activo
                </p>
                <p className="text-2xl font-rustic font-bold text-emerald-400 mt-0.5">
                  {employees.filter((e) => e.is_active !== false).length}
                </p>
              </div>
              <div className="p-2.5 rounded-xl border bg-emerald-500/10 border-emerald-500/30 text-emerald-400">
                <CheckCircle2 className="w-5 h-5" />
              </div>
            </div>

            <div
              onClick={() => setActiveTab('roles')}
              className="bg-[color:var(--store-card-bg)] border border-[color:var(--store-border)] hover:border-[var(--brand-primary,#e59324)] rounded-2xl p-4 flex items-center justify-between cursor-pointer transition-colors"
            >
              <div>
                <p className="text-[11px] uppercase tracking-wider text-[color:var(--store-text-muted)] font-semibold">
                  Roles del Local
                </p>
                <p className="text-2xl font-rustic font-bold text-white mt-0.5">
                  {roles.length}
                </p>
                <p className="text-[10px] mt-0.5" style={{ color: primaryColor }}>
                  Configurar permisos por sección ➔
                </p>
              </div>
              <div
                className="p-2.5 rounded-xl border"
                style={{
                  backgroundColor: `${primaryColor}15`,
                  borderColor: `${primaryColor}35`,
                  color: primaryColor,
                }}
              >
                <Shield className="w-5 h-5" />
              </div>
            </div>
          </div>

          {/* Buscador y Filtro por Rol */}
          <div className="bg-[color:var(--store-card-bg)] border border-[color:var(--store-border)] rounded-2xl p-4 flex flex-col md:flex-row gap-3 items-center justify-between">
            <div className="relative w-full md:w-80">
              <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-white/40" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar por nombre, correo o teléfono..."
                className="w-full bg-[color:var(--store-subtle-bg)] border border-[color:var(--store-border)] rounded-xl pl-10 pr-4 py-2 text-xs sm:text-sm text-white placeholder-white/40 focus:outline-none focus:border-[var(--brand-primary,#e59324)]"
              />
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto w-full md:w-auto pb-1 md:pb-0 scrollbar-none">
              <button
                type="button"
                onClick={() => setRoleFilter('all')}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap border transition-all ${roleFilter === 'all' ? 'text-white shadow-md' : 'text-[color:var(--store-text-muted)] hover:text-white'
                  }`}
                style={
                  roleFilter === 'all'
                    ? { backgroundColor: primaryColor, borderColor: primaryColor }
                    : { backgroundColor: 'var(--store-subtle-bg)', borderColor: 'var(--store-border)' }
                }
              >
                Todos ({employees.length})
              </button>
              {roles.map((r) => {
                const count = employees.filter((e) => e.role_slug === r.slug).length
                const active = roleFilter === r.slug
                return (
                  <button
                    key={r.slug}
                    type="button"
                    onClick={() => setRoleFilter(r.slug)}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap border transition-all ${active ? 'text-white shadow-md' : 'text-[color:var(--store-text-muted)] hover:text-white'
                      }`}
                    style={
                      active
                        ? { backgroundColor: r.color || primaryColor, borderColor: r.color || primaryColor }
                        : { backgroundColor: 'var(--store-subtle-bg)', borderColor: 'var(--store-border)' }
                    }
                  >
                    {getRoleEmoji(r.slug)} {r.name} ({count})
                  </button>
                )
              })}
            </div>
          </div>

          {/* Grilla de Empleados */}
          {filteredEmployees.length === 0 ? (
            <div className="bg-[color:var(--store-card-bg)] border border-[color:var(--store-border)] rounded-3xl p-12 text-center space-y-3">
              <Users className="w-12 h-12 mx-auto text-[color:var(--store-text-faint)] opacity-60" />
              <h3 className="text-lg font-rustic font-bold text-white">
                No se encontraron empleados
              </h3>
              <p className="text-xs text-[color:var(--store-text-muted)] max-w-md mx-auto">
                {searchQuery || roleFilter !== 'all'
                  ? 'Prueba cambiando el filtro de búsqueda o rol.'
                  : 'Comienza registrando a tus cocineros, cajeros o encargados para que accedan con su propio usuario.'}
              </p>
              <button
                type="button"
                onClick={openCreateEmployeeModal}
                className="btn-primary inline-flex items-center gap-2 py-2.5 px-5 text-xs font-bold rounded-xl"
              >
                <UserPlus className="w-4 h-4" />
                <span>Dar de Alta Primer Empleado</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredEmployees.map((emp) => {
                const resolved = resolveRolePermissions(emp, roles)
                const isSelf = emp.id === currentUser?.id
                const empColor = resolved.slug === 'admin' ? primaryColor : resolved.color
                const canManageTarget =
                  currentRoleInfo.isFullAdmin || !resolved.isFullAdmin

                return (
                  <div
                    key={emp.id}
                    className={`bg-[color:var(--store-card-bg)] border rounded-2xl p-5 flex flex-col justify-between gap-4 shadow-lg transition-all ${emp.is_active === false ? 'opacity-65' : ''
                      }`}
                    style={{
                      borderColor: isSelf
                        ? `${primaryColor}60`
                        : 'var(--store-border, #382b21)',
                    }}
                  >
                    <div className="space-y-3.5">
                      {/* Encabezado del Empleado */}
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className="w-11 h-11 rounded-2xl flex items-center justify-center font-rustic font-bold text-sm shrink-0 border"
                            style={{
                              backgroundColor: `${empColor}20`,
                              borderColor: `${empColor}50`,
                              color: empColor,
                            }}
                          >
                            {getInitials(emp.full_name)}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <h3 className="font-rustic font-bold text-white text-base truncate">
                                {emp.full_name}
                              </h3>
                              {isSelf && (
                                <span
                                  className="text-[9px] font-bold uppercase px-2 py-0.5 rounded-full border"
                                  style={{
                                    backgroundColor: `${primaryColor}20`,
                                    borderColor: `${primaryColor}50`,
                                    color: primaryColor,
                                  }}
                                >
                                  Tú
                                </span>
                              )}
                            </div>

                            {/* Rol Asignado */}
                            <span
                              className="inline-flex items-center gap-1 text-[10px] font-bold px-2.5 py-0.5 rounded-full border mt-1"
                              style={{
                                backgroundColor: `${empColor}18`,
                                borderColor: `${empColor}45`,
                                color: empColor,
                              }}
                            >
                              <span>{resolved.badgeEmoji}</span>
                              <span>{resolved.name}</span>
                            </span>
                          </div>
                        </div>

                        {/* Estado Activo/Desactivado */}
                        <span
                          className={`text-[10px] font-bold px-2.5 py-1 rounded-lg border shrink-0 ${emp.is_active !== false
                            ? 'bg-emerald-950/60 text-emerald-300 border-emerald-500/40'
                            : 'bg-rose-950/60 text-rose-300 border-rose-500/40'
                            }`}
                        >
                          {emp.is_active !== false ? 'Activo' : 'Desactivado'}
                        </span>
                      </div>

                      {/* Datos de Contacto */}
                      <div className="space-y-1.5 text-xs text-[color:var(--store-text-muted)] bg-[color:var(--store-subtle-bg)] p-3 rounded-xl border border-[color:var(--store-border)]">
                        <div className="flex items-center gap-2 truncate">
                          <Mail className="w-3.5 h-3.5 shrink-0" style={{ color: primaryColor }} />
                          <span className="truncate">
                            {emp.email || 'Correo vinculado en Supabase Auth'}
                          </span>
                        </div>
                        {emp.phone && (
                          <div className="flex items-center gap-2 truncate">
                            <Phone className="w-3.5 h-3.5 shrink-0" style={{ color: primaryColor }} />
                            <span className="truncate">{emp.phone}</span>
                          </div>
                        )}
                      </div>

                      {/* Vista previa de Secciones Habilitadas para su Rol */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[10px]">
                          <span className="font-bold uppercase tracking-wider text-[color:var(--store-text-faint)]">
                            Secciones Permitidas ({resolved.allowedSections.length}/{ADMIN_SECTIONS.length})
                          </span>
                          <button
                            type="button"
                            onClick={() => setActiveTab('roles')}
                            className="hover:underline font-semibold"
                            style={{ color: primaryColor }}
                          >
                            Ajustar rol
                          </button>
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {ADMIN_SECTIONS.filter((sec) =>
                            resolved.allowedSections.includes(sec.href)
                          ).map((sec) => (
                            <span
                              key={sec.href}
                              className="text-[10px] px-2 py-0.5 rounded-md bg-[color:var(--store-subtle-bg)] border border-[color:var(--store-border)] text-[color:var(--store-text-soft)]"
                            >
                              {sec.shortName}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Acciones del Empleado */}
                    <div className="pt-3 border-t border-[color:var(--store-border)] flex items-center justify-between gap-2">
                      {canManageTarget ? (
                        <>
                          <button
                            type="button"
                            onClick={() => openEditEmployeeModal(emp)}
                            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-[color:var(--store-subtle-bg)] hover:bg-white/10 text-[color:var(--store-text-soft)] hover:text-white border border-[color:var(--store-border)] transition-colors"
                          >
                            <Edit3 className="w-3.5 h-3.5" style={{ color: primaryColor }} />
                            <span>Editar / Rol</span>
                          </button>

                          <div className="flex items-center gap-1.5">
                            {!isSelf && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleToggleEmployeeActive(emp)}
                                  title={
                                    emp.is_active !== false
                                      ? 'Desactivar acceso temporalmente'
                                      : 'Reactivar acceso del empleado'
                                  }
                                  className={`p-2 rounded-xl border text-xs transition-colors ${emp.is_active !== false
                                    ? 'text-amber-300 border-amber-500/30 hover:bg-amber-500/10'
                                    : 'text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/10'
                                    }`}
                                >
                                  <Power className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteEmployee(emp)}
                                  title="Eliminar empleado del local"
                                  className="p-2 rounded-xl border border-transparent text-[color:var(--store-text-faint)] hover:text-rose-400 hover:border-rose-500/30 hover:bg-rose-500/10 transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </>
                      ) : (
                        <span className="text-[11px] text-[color:var(--store-text-faint)] italic">
                          Cuenta protegida de Administrador
                        </span>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      ) : (
        /* ===================================================================== */
        /* PESTAÑA 2: GESTOR DINÁMICO DE ROLES Y PERMISOS POR SECCIÓN            */
        /* ===================================================================== */
        <div className="space-y-5">
          {/* Explicación del Gestor de Roles */}
          <div className="bg-[color:var(--store-card-bg)] border border-[color:var(--store-border)] rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-sm font-bold text-white flex items-center gap-2">
                <Sparkles className="w-4 h-4" style={{ color: primaryColor }} />
                <span>Control de Acceso por Rol en Tiempo Real</span>
              </p>
              <p className="text-xs text-[color:var(--store-text-muted)]">
                Activa o desactiva qué módulos puede ver cada rol de tu restaurante. Por ejemplo, puedes hacer que <strong>Cocinero</strong> acceda únicamente a <em>Cocina en Vivo</em> e <em>Inventario</em>. El rol <strong>Administrador</strong> conserva siempre acceso total para evitar bloqueos.
              </p>
            </div>
          </div>

          {roleGlobalError && (
            <div className="bg-rose-950/50 border border-rose-500/50 text-rose-200 text-xs p-4 rounded-2xl flex items-center gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
              <span>{roleGlobalError}</span>
            </div>
          )}

          {/* Tarjetas de Roles con su Matriz de Secciones */}
          <div className="space-y-5">
            {roles.map((role) => {
              const isAdminRole = role.slug === 'admin'
              const draft = roleDrafts[role.slug] || {
                name: role.name,
                description: role.description || '',
                color: role.color || primaryColor,
                allowed_sections: role.allowed_sections,
              }
              const roleColor = isAdminRole ? primaryColor : draft.color
              const assignedEmployeesCount = employees.filter(
                (e) => e.role_slug === role.slug
              ).length
              const dirty = hasRoleChanges(role)
              const isSaving = savingRoleSlug === role.slug
              const justSaved = savedRoleSlug === role.slug

              return (
                <div
                  key={role.slug}
                  className="bg-[color:var(--store-card-bg)] border rounded-3xl p-5 sm:p-6 space-y-5 shadow-xl transition-all"
                  style={{
                    borderColor: dirty
                      ? primaryColor
                      : 'var(--store-border, #382b21)',
                  }}
                >
                  {/* Cabecera del Rol */}
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-[color:var(--store-border)]">
                    <div className="space-y-2 flex-1">
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <span
                          className="text-xs font-bold px-3 py-1 rounded-full border inline-flex items-center gap-1.5"
                          style={{
                            backgroundColor: `${roleColor}20`,
                            borderColor: `${roleColor}55`,
                            color: roleColor,
                          }}
                        >
                          <span>{getRoleEmoji(role.slug)}</span>
                          <span>{draft.name || role.name}</span>
                        </span>

                        <span className="text-[10px] px-2.5 py-0.5 rounded-lg bg-[color:var(--store-subtle-bg)] border border-[color:var(--store-border)] text-[color:var(--store-text-muted)] font-semibold">
                          {role.is_system ? 'Rol Base del Local' : 'Rol Personalizado'}
                        </span>

                        <span className="text-[10px] px-2.5 py-0.5 rounded-lg bg-[color:var(--store-subtle-bg)] border border-[color:var(--store-border)] text-[color:var(--store-text-soft)]">
                          {assignedEmployeesCount} empleado{assignedEmployeesCount === 1 ? '' : 's'}
                        </span>
                      </div>

                      {isAdminRole ? (
                        <p className="text-xs text-[color:var(--store-text-muted)]">
                          {role.description ||
                            'Acceso total protegido a todas las secciones del panel de administración.'}
                        </p>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                          <div>
                            <label className="text-[10px] uppercase tracking-wider text-[color:var(--store-text-faint)] font-bold">
                              Nombre visible del Rol
                            </label>
                            <input
                              type="text"
                              value={draft.name}
                              onChange={(e) =>
                                setRoleDrafts((prev) => ({
                                  ...prev,
                                  [role.slug]: { ...draft, name: e.target.value },
                                }))
                              }
                              className="mt-1 w-full bg-[color:var(--store-subtle-bg)] border border-[color:var(--store-border)] rounded-xl px-3 py-1.5 text-xs text-white focus:outline-none focus:border-[var(--brand-primary,#e59324)]"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] uppercase tracking-wider text-[color:var(--store-text-faint)] font-bold">
                              Descripción / Función
                            </label>
                            <input
                              type="text"
                              value={draft.description}
                              onChange={(e) =>
                                setRoleDrafts((prev) => ({
                                  ...prev,
                                  [role.slug]: { ...draft, description: e.target.value },
                                }))
                              }
                              placeholder="Ej: Encargado de cocina e inventario..."
                              className="mt-1 w-full bg-[color:var(--store-subtle-bg)] border border-[color:var(--store-border)] rounded-xl px-3 py-1.5 text-xs text-white focus:outline-none focus:border-[var(--brand-primary,#e59324)]"
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Selector de Color y Botones de Guardado */}
                    <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                      {!isAdminRole && (
                        <div className="flex items-center gap-1 bg-[color:var(--store-subtle-bg)] px-2.5 py-1.5 rounded-xl border border-[color:var(--store-border)]">
                          {ROLE_COLOR_PRESETS.map((c) => (
                            <button
                              key={c.value}
                              type="button"
                              title={`Color ${c.name}`}
                              onClick={() =>
                                setRoleDrafts((prev) => ({
                                  ...prev,
                                  [role.slug]: { ...draft, color: c.value },
                                }))
                              }
                              className={`w-4 h-4 rounded-full transition-transform ${draft.color === c.value
                                ? 'scale-125 ring-2 ring-white'
                                : 'opacity-70 hover:opacity-100'
                                }`}
                              style={{ backgroundColor: c.value }}
                            />
                          ))}
                        </div>
                      )}

                      {isAdminRole ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-bold px-3.5 py-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300">
                          <Lock className="w-3.5 h-3.5" />
                          <span>Acceso Total Protegido</span>
                        </span>
                      ) : (
                        <>
                          {justSaved && !dirty && (
                            <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-400 px-2">
                              <Check className="w-4 h-4" />
                              ¡Guardado!
                            </span>
                          )}

                          <button
                            type="button"
                            disabled={!dirty || isSaving}
                            onClick={() => handleSaveRoleDraft(role)}
                            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all ${dirty
                              ? 'text-white shadow-lg hover:brightness-110'
                              : 'bg-[color:var(--store-subtle-bg)] text-[color:var(--store-text-faint)] border border-[color:var(--store-border)] cursor-not-allowed'
                              }`}
                            style={
                              dirty
                                ? {
                                  background: `linear-gradient(135deg, ${primaryColor}, ${secondaryColor})`,
                                }
                                : undefined
                            }
                          >
                            {isSaving ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Check className="w-3.5 h-3.5" />
                            )}
                            <span>Guardar Permisos</span>
                          </button>

                          {!role.is_system && (
                            <button
                              type="button"
                              onClick={() => handleDeleteCustomRole(role)}
                              title="Eliminar rol personalizado"
                              className="p-2 rounded-xl border border-[color:var(--store-border)] text-[color:var(--store-text-faint)] hover:text-rose-400 hover:border-rose-500/40 hover:bg-rose-500/10 transition-colors"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  {/* Matriz de Secciones del Panel /admin */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-[color:var(--store-text-muted)]">
                        Secciones Habilitadas para {draft.name || role.name} ({draft.allowed_sections.length} de {ADMIN_SECTIONS.length})
                      </span>

                      {!isAdminRole && (
                        <div className="flex items-center gap-3 text-[11px]">
                          <button
                            type="button"
                            onClick={() =>
                              setRoleDrafts((prev) => ({
                                ...prev,
                                [role.slug]: {
                                  ...draft,
                                  allowed_sections: [...ALL_ADMIN_PATHS],
                                },
                              }))
                            }
                            className="hover:underline text-[color:var(--store-text-soft)]"
                          >
                            Marcar todas
                          </button>
                          {role.slug === 'cook' && (
                            <button
                              type="button"
                              onClick={() =>
                                setRoleDrafts((prev) => ({
                                  ...prev,
                                  [role.slug]: {
                                    ...draft,
                                    allowed_sections: ['/admin/cocina'],
                                  },
                                }))
                              }
                              className="hover:underline text-[color:var(--store-text-faint)]"
                            >
                              Solo Cocina
                            </button>
                          )}
                          {role.slug === 'seller' && (
                            <button
                              type="button"
                              onClick={() =>
                                setRoleDrafts((prev) => ({
                                  ...prev,
                                  [role.slug]: {
                                    ...draft,
                                    allowed_sections: ['/admin/pos', '/admin/cocina'],
                                  },
                                }))
                              }
                              className="hover:underline text-[color:var(--store-text-faint)]"
                            >
                              POS + Cocina
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      {ADMIN_SECTIONS.map((sec) => {
                        const IconComp = SECTION_ICONS[sec.href] || Shield
                        const checked =
                          isAdminRole || draft.allowed_sections.includes(sec.href)

                        return (
                          <button
                            key={sec.href}
                            type="button"
                            disabled={isAdminRole}
                            onClick={() => toggleDraftSection(role.slug, sec.href)}
                            className={`text-left p-3.5 rounded-2xl border transition-all flex items-start gap-3 ${isAdminRole ? 'cursor-default' : 'cursor-pointer hover:brightness-110'
                              } ${checked
                                ? 'shadow-md'
                                : 'bg-[color:var(--store-subtle-bg)] border-[color:var(--store-border)] opacity-60 hover:opacity-90'
                              }`}
                            style={
                              checked
                                ? {
                                  backgroundColor: `${roleColor}16`,
                                  borderColor: `${roleColor}55`,
                                }
                                : undefined
                            }
                          >
                            <div
                              className={`w-5 h-5 rounded-lg flex items-center justify-center shrink-0 mt-0.5 border ${checked
                                ? 'text-white'
                                : 'border-white/20 bg-black/30 text-transparent'
                                }`}
                              style={
                                checked
                                  ? {
                                    backgroundColor: roleColor,
                                    borderColor: roleColor,
                                  }
                                  : undefined
                              }
                            >
                              <Check className="w-3.5 h-3.5" />
                            </div>

                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <IconComp
                                  className="w-3.5 h-3.5 shrink-0"
                                  style={{
                                    color: checked
                                      ? roleColor
                                      : 'var(--store-text-faint)',
                                  }}
                                />
                                <span
                                  className={`text-xs font-bold truncate ${checked
                                    ? 'text-white'
                                    : 'text-[color:var(--store-text-muted)]'
                                    }`}
                                >
                                  {sec.name}
                                </span>
                              </div>
                              <p className="text-[10px] text-[color:var(--store-text-faint)] line-clamp-2 mt-1 leading-snug">
                                {sec.description}
                              </p>
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: ALTA / EDICIÓN DE EMPLEADO                                         */}
      {/* ========================================================================= */}
      {isEmpModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm overflow-y-auto">
          <div className="bg-[color:var(--store-card-bg)] border border-[color:var(--store-border)] rounded-3xl w-full max-w-xl max-h-[92vh] overflow-y-auto shadow-2xl p-6 sm:p-8 space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-[color:var(--store-border)]">
              <div className="flex items-center gap-3">
                <div
                  className="p-2.5 rounded-xl text-white shadow-md"
                  style={{ backgroundColor: primaryColor }}
                >
                  <UserPlus className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-xl font-bold font-rustic text-white">
                    {editingEmployee ? 'Editar Empleado & Rol' : 'Registrar Nuevo Empleado'}
                  </h2>
                  <p className="text-xs text-[color:var(--store-text-muted)]">
                    {editingEmployee
                      ? 'Actualiza su rol, estado o datos de contacto.'
                      : `Crea su usuario vinculado a ${restaurant?.name || 'tu local'} sin cerrar tu sesión.`}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsEmpModalOpen(false)}
                className="p-2 text-[color:var(--store-text-faint)] hover:text-white hover:bg-white/5 rounded-xl"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {empError && (
              <div className="bg-rose-950/50 border border-rose-500/50 text-rose-200 text-xs p-3.5 rounded-xl flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
                <span>{empError}</span>
              </div>
            )}

            {resetEmailSentMsg && (
              <div className="bg-emerald-950/50 border border-emerald-500/40 text-emerald-200 text-xs p-3.5 rounded-xl flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
                <span>{resetEmailSentMsg}</span>
              </div>
            )}

            <form onSubmit={handleEmployeeSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2 space-y-1.5">
                  <label className="text-xs font-semibold text-[color:var(--store-text-soft)]">
                    Nombre y Apellido *
                  </label>
                  <input
                    type="text"
                    value={empName}
                    onChange={(e) => setEmpName(e.target.value)}
                    placeholder="Ej: Ernesto Perez"
                    required
                    className="w-full bg-[color:var(--store-subtle-bg)] border border-[color:var(--store-border)] rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:border-[var(--brand-primary,#e59324)]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-[color:var(--store-text-soft)]">
                    Correo Electrónico (Login) *
                  </label>
                  <input
                    type="email"
                    value={empEmail}
                    onChange={(e) => setEmpEmail(e.target.value)}
                    placeholder="Ej: ernesto@rotiseria.com"
                    disabled={Boolean(editingEmployee)}
                    required={!editingEmployee}
                    className="w-full bg-[color:var(--store-subtle-bg)] border border-[color:var(--store-border)] rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:border-[var(--brand-primary,#e59324)] disabled:opacity-60"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-[color:var(--store-text-soft)]">
                    Teléfono / WhatsApp (opcional)
                  </label>
                  <input
                    type="text"
                    value={empPhone}
                    onChange={(e) => setEmpPhone(e.target.value)}
                    placeholder="Ej: +54 9 11 5522-3344"
                    className="w-full bg-[color:var(--store-subtle-bg)] border border-[color:var(--store-border)] rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:border-[var(--brand-primary,#e59324)]"
                  />
                </div>

                {/* Contraseña inicial o cambio de contraseña */}
                <div className="sm:col-span-2 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-[color:var(--store-text-soft)]">
                      {editingEmployee
                        ? 'Nueva Contraseña (opcional)'
                        : 'Contraseña Inicial de Ingreso *'}
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setEmpPassword(generateRandomPassword())
                          setShowEmpPassword(true)
                        }}
                        className="text-[11px] font-semibold hover:underline flex items-center gap-1"
                        style={{ color: primaryColor }}
                      >
                        <KeyRound className="w-3 h-3" />
                        <span>Generar clave</span>
                      </button>
                      {editingEmployee?.email && !isDemo && (
                        <button
                          type="button"
                          onClick={handleSendPasswordReset}
                          className="text-[11px] text-[color:var(--store-text-muted)] hover:text-white underline"
                        >
                          Enviar email de recuperación
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="relative">
                    <input
                      type={showEmpPassword ? 'text' : 'password'}
                      value={empPassword}
                      onChange={(e) => setEmpPassword(e.target.value)}
                      placeholder={
                        editingEmployee
                          ? 'Dejar vacío para mantener su contraseña actual'
                          : 'Mínimo 6 caracteres'
                      }
                      required={!editingEmployee}
                      className="w-full bg-[color:var(--store-subtle-bg)] border border-[color:var(--store-border)] rounded-xl pl-4 pr-10 py-2.5 text-sm text-white font-mono focus:outline-none focus:border-[var(--brand-primary,#e59324)]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowEmpPassword((v) => !v)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-[color:var(--store-text-muted)] hover:text-white"
                    >
                      {showEmpPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>
              </div>

              {/* Selección Visual del Rol */}
              <div className="space-y-2 pt-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-[color:var(--store-text-soft)]">
                    Rol Asignado en el Local *
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setIsEmpModalOpen(false)
                      setActiveTab('roles')
                    }}
                    className="text-[11px] font-semibold hover:underline"
                    style={{ color: primaryColor }}
                  >
                    Configurar permisos de roles ➔
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {roles
                    .filter((r) => currentRoleInfo.isFullAdmin || r.slug !== 'admin')
                    .map((r) => {
                      const selected = empRoleSlug === r.slug
                      const rColor = r.slug === 'admin' ? primaryColor : r.color
                      const isSelfAdminLock =
                        editingEmployee?.id === currentUser?.id &&
                        currentRoleInfo.isFullAdmin &&
                        r.slug !== 'admin'

                      return (
                        <button
                          key={r.slug}
                          type="button"
                          disabled={isSelfAdminLock}
                          onClick={() => setEmpRoleSlug(r.slug)}
                          className={`text-left p-3 rounded-2xl border transition-all ${selected
                            ? 'shadow-md'
                            : 'bg-[color:var(--store-subtle-bg)] border-[color:var(--store-border)] opacity-75 hover:opacity-100'
                            } ${isSelfAdminLock ? 'opacity-40 cursor-not-allowed' : ''}`}
                          style={
                            selected
                              ? {
                                backgroundColor: `${rColor}18`,
                                borderColor: rColor,
                              }
                              : undefined
                          }
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-white flex items-center gap-1.5">
                              <span>{getRoleEmoji(r.slug)}</span>
                              <span>{r.name}</span>
                            </span>
                            {selected && (
                              <Check className="w-4 h-4 shrink-0" style={{ color: rColor }} />
                            )}
                          </div>
                          <p className="text-[10px] text-[color:var(--store-text-muted)] mt-1">
                            {r.allowed_sections.length} secci{r.allowed_sections.length === 1 ? 'ón' : 'ones'} habilitada{r.allowed_sections.length === 1 ? '' : 's'}
                          </p>
                        </button>
                      )
                    })}
                </div>

                {/* Resumen de secciones a las que tendrá acceso */}
                <div className="bg-[color:var(--store-subtle-bg)] border border-[color:var(--store-border)] rounded-xl p-3 space-y-1.5">
                  <p className="text-[11px] text-[color:var(--store-text-muted)]">
                    Con el rol <strong className="text-white">{selectedModalRoleResolved.name}</strong> podrá ingresar únicamente a:
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {ADMIN_SECTIONS.filter((s) =>
                      selectedModalRoleResolved.allowedSections.includes(s.href)
                    ).map((s) => (
                      <span
                        key={s.href}
                        className="text-[10px] font-semibold px-2.5 py-0.5 rounded-lg border text-white"
                        style={{
                          backgroundColor: `${selectedModalRoleResolved.color}22`,
                          borderColor: `${selectedModalRoleResolved.color}55`,
                        }}
                      >
                        ✓ {s.name}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              {editingEmployee && editingEmployee.id !== currentUser?.id && (
                <label className="flex items-center gap-2.5 pt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={empIsActive}
                    onChange={(e) => setEmpIsActive(e.target.checked)}
                    className="w-4 h-4 rounded cursor-pointer"
                    style={{ accentColor: primaryColor }}
                  />
                  <span className="text-xs text-[color:var(--store-text-soft)] font-medium">
                    Cuenta activa (desmárcala para suspender temporalmente su ingreso al panel)
                  </span>
                </label>
              )}

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-[color:var(--store-border)]">
                <button
                  type="button"
                  onClick={() => setIsEmpModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl text-xs font-semibold text-[color:var(--store-text-muted)] hover:text-white hover:bg-white/5"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={empSaving}
                  className="btn-primary px-6 py-2.5 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 shadow-lg"
                >
                  {empSaving ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Check className="w-4 h-4" />
                  )}
                  <span>
                    {editingEmployee ? 'Guardar Cambios' : 'Crear Empleado'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: CREDENCIALES DEL NUEVO EMPLEADO LISTAS PARA COMPARTIR              */}
      {/* ========================================================================= */}
      {createdCredentials && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="bg-[color:var(--store-card-bg)] border border-[color:var(--store-border)] rounded-3xl w-full max-w-md p-6 sm:p-7 space-y-5 shadow-2xl">
            <div className="flex items-center gap-3">
              <div className="p-3 rounded-2xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-400">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-lg font-rustic font-bold text-white">
                  ¡Empleado dado de alta!
                </h3>
                <p className="text-xs text-[color:var(--store-text-muted)]">
                  Comparte estos datos con <strong>{createdCredentials.fullName}</strong>.
                </p>
              </div>
            </div>

            <div className="bg-[color:var(--store-subtle-bg)] border border-[color:var(--store-border)] rounded-2xl p-4 space-y-2 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-[color:var(--store-text-muted)]">Empleado:</span>
                <span className="font-bold text-white">{createdCredentials.fullName}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[color:var(--store-text-muted)]">Rol asignado:</span>
                <span className="font-bold" style={{ color: primaryColor }}>
                  {createdCredentials.roleName}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[color:var(--store-text-muted)]">Correo:</span>
                <span className="font-mono text-white">{createdCredentials.email}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[color:var(--store-text-muted)]">Contraseña:</span>
                <span className="font-mono font-bold text-emerald-300">
                  {createdCredentials.password}
                </span>
              </div>
            </div>

            {createdCredentials.requiresEmailConfirmation && (
              <div className="bg-amber-950/50 border border-amber-500/40 text-amber-200 text-[11px] p-3 rounded-xl leading-relaxed">
                <strong>Nota:</strong> Supabase envió un correo de verificación a{' '}
                <span className="underline">{createdCredentials.email}</span>. El empleado debe confirmarlo antes de su primer ingreso (o puedes desactivar <em>&quot;Confirm email&quot;</em> en Supabase Auth para ingresos inmediatos).
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2.5">
              <button
                type="button"
                onClick={handleCopyCredentials}
                className="btn-primary flex-1 py-2.5 px-4 rounded-xl text-xs font-bold flex items-center justify-center gap-2"
              >
                {copiedCredentials ? (
                  <>
                    <Check className="w-4 h-4" />
                    <span>¡Copiado al portapapeles!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4" />
                    <span>Copiar datos para WhatsApp</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => setCreatedCredentials(null)}
                className="py-2.5 px-4 rounded-xl text-xs font-semibold bg-[color:var(--store-subtle-bg)] border border-[color:var(--store-border)] text-white hover:bg-white/10"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: CREAR NUEVO ROL PERSONALIZADO                                      */}
      {/* ========================================================================= */}
      {isRoleModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm overflow-y-auto">
          <div className="bg-[color:var(--store-card-bg)] border border-[color:var(--store-border)] rounded-3xl w-full max-w-xl max-h-[92vh] overflow-y-auto shadow-2xl p-6 sm:p-8 space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-[color:var(--store-border)]">
              <div className="flex items-center gap-3">
                <div
                  className="p-2.5 rounded-xl text-white shadow-md"
                  style={{ backgroundColor: newRoleColor }}
                >
                  <Shield className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-xl font-bold font-rustic text-white">
                    Crear Rol Personalizado
                  </h2>
                  <p className="text-xs text-[color:var(--store-text-muted)]">
                    Diseña un perfil a medida para tu equipo y elige sus secciones permitidas.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsRoleModalOpen(false)}
                className="p-2 text-[color:var(--store-text-faint)] hover:text-white hover:bg-white/5 rounded-xl"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {newRoleError && (
              <div className="bg-rose-950/50 border border-rose-500/50 text-rose-200 text-xs p-3.5 rounded-xl flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
                <span>{newRoleError}</span>
              </div>
            )}

            <form onSubmit={handleCreateCustomRole} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[color:var(--store-text-soft)]">
                  Nombre del Rol *
                </label>
                <input
                  type="text"
                  value={newRoleName}
                  onChange={(e) => setNewRoleName(e.target.value)}
                  placeholder="Ej: Encargado de Turno, Jefe de Cocina, Cajero Noche..."
                  required
                  className="w-full bg-[color:var(--store-subtle-bg)] border border-[color:var(--store-border)] rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:border-[var(--brand-primary,#e59324)]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[color:var(--store-text-soft)]">
                  Descripción breve (opcional)
                </label>
                <input
                  type="text"
                  value={newRoleDesc}
                  onChange={(e) => setNewRoleDesc(e.target.value)}
                  placeholder="Ej: Supervisa cocina, stock y catálogo de productos"
                  className="w-full bg-[color:var(--store-subtle-bg)] border border-[color:var(--store-border)] rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:border-[var(--brand-primary,#e59324)]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[color:var(--store-text-soft)]">
                  Color Identificador
                </label>
                <div className="flex flex-wrap gap-2">
                  {ROLE_COLOR_PRESETS.map((c) => (
                    <button
                      key={c.value}
                      type="button"
                      onClick={() => setNewRoleColor(c.value)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold border flex items-center gap-2 transition-all ${newRoleColor === c.value
                        ? 'text-white shadow-md'
                        : 'bg-[color:var(--store-subtle-bg)] border-[color:var(--store-border)] text-[color:var(--store-text-muted)]'
                        }`}
                      style={
                        newRoleColor === c.value
                          ? { backgroundColor: `${c.value}25`, borderColor: c.value, color: c.value }
                          : undefined
                      }
                    >
                      <span
                        className="w-3 h-3 rounded-full"
                        style={{ backgroundColor: c.value }}
                      />
                      <span>{c.name}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2 pt-1">
                <label className="text-xs font-semibold text-[color:var(--store-text-soft)]">
                  Secciones a las que podrá acceder *
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {ADMIN_SECTIONS.map((sec) => {
                    const checked = newRoleSections.includes(sec.href)
                    const IconComp = SECTION_ICONS[sec.href] || Shield
                    return (
                      <button
                        key={sec.href}
                        type="button"
                        onClick={() =>
                          setNewRoleSections((prev) =>
                            prev.includes(sec.href)
                              ? prev.filter((item) => item !== sec.href)
                              : normalizeAllowedSections([...prev, sec.href])
                          )
                        }
                        className={`text-left p-3 rounded-xl border flex items-center gap-2.5 transition-all ${checked
                          ? 'shadow-sm'
                          : 'bg-[color:var(--store-subtle-bg)] border-[color:var(--store-border)] opacity-70 hover:opacity-100'
                          }`}
                        style={
                          checked
                            ? {
                              backgroundColor: `${newRoleColor}18`,
                              borderColor: newRoleColor,
                            }
                            : undefined
                        }
                      >
                        <div
                          className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 ${checked ? 'text-white' : 'border-white/25 text-transparent'
                            }`}
                          style={
                            checked
                              ? { backgroundColor: newRoleColor, borderColor: newRoleColor }
                              : undefined
                          }
                        >
                          <Check className="w-3 h-3" />
                        </div>
                        <IconComp
                          className="w-4 h-4 shrink-0"
                          style={{ color: checked ? newRoleColor : 'var(--store-text-faint)' }}
                        />
                        <span className="text-xs font-bold text-white truncate">
                          {sec.name}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-[color:var(--store-border)]">
                <button
                  type="button"
                  onClick={() => setIsRoleModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl text-xs font-semibold text-[color:var(--store-text-muted)] hover:text-white hover:bg-white/5"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={creatingRole}
                  className="btn-primary px-6 py-2.5 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 shadow-lg"
                >
                  {creatingRole ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Plus className="w-4 h-4" />
                  )}
                  <span>Crear Rol</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
