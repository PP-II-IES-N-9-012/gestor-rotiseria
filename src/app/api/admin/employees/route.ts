import { createClient } from '@supabase/supabase-js'
import { toBaseUserRole } from '@/lib/permissions'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || ''

function createStatelessClient(accessToken?: string) {
  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    ...(accessToken
      ? {
          global: {
            headers: {
              Authorization: `Bearer ${accessToken}`,
            },
          },
        }
      : {}),
  })
}

function createServiceClient() {
  if (!supabaseServiceRoleKey) return null
  return createClient(supabaseUrl, supabaseServiceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  })
}

interface AuthorizedCaller {
  userId: string
  restaurantId: string
  isFullAdmin: boolean
  callerClient: ReturnType<typeof createStatelessClient>
  serviceClient: ReturnType<typeof createStatelessClient> | null
}

async function authorizeEmployeeManager(
  request: Request,
  targetRestaurantId: string
): Promise<{ ok: true; caller: AuthorizedCaller } | { ok: false; status: number; error: string }> {
  const authHeader = request.headers.get('authorization') || ''
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : ''

  if (!token) {
    return { ok: false, status: 401, error: 'No se encontró token de autenticación.' }
  }

  if (!targetRestaurantId) {
    return { ok: false, status: 400, error: 'Falta identificar el restaurante (restaurantId).' }
  }

  const callerClient = createStatelessClient(token)
  const serviceClient = createServiceClient()

  const {
    data: { user },
    error: authError,
  } = await callerClient.auth.getUser(token)

  if (authError || !user) {
    return { ok: false, status: 401, error: 'Sesión inválida o expirada. Vuelve a iniciar sesión.' }
  }

  const db = serviceClient || callerClient

  // Consultar perfil del usuario que ejecuta la acción (con fallback pre-migración)
  let profile: any = null
  const { data: fullProfile, error: fullErr } = await db
    .from('profiles')
    .select('id, restaurant_id, role, role_slug, custom_role_id, is_active')
    .eq('id', user.id)
    .maybeSingle()

  if (!fullErr && fullProfile) {
    profile = fullProfile
  } else {
    const { data: basicProfile } = await db
      .from('profiles')
      .select('id, restaurant_id, role')
      .eq('id', user.id)
      .maybeSingle()
    profile = basicProfile ? { ...basicProfile, role_slug: basicProfile.role, is_active: true } : null
  }

  if (!profile || profile.restaurant_id !== targetRestaurantId) {
    return {
      ok: false,
      status: 403,
      error: 'No tienes permisos sobre este restaurante.',
    }
  }

  if (profile.is_active === false) {
    return {
      ok: false,
      status: 403,
      error: 'Tu cuenta se encuentra desactivada.',
    }
  }

  const effectiveSlug = (profile.role_slug || profile.role || '').toString().toLowerCase()
  const isFullAdmin = profile.role === 'admin' || effectiveSlug === 'admin'

  if (!isFullAdmin) {
    // Verificar si su rol personalizado o editado tiene habilitado '/admin/empleados'
    const { data: roleRow } = await db
      .from('restaurant_roles')
      .select('allowed_sections')
      .eq('restaurant_id', targetRestaurantId)
      .eq('slug', effectiveSlug)
      .maybeSingle()

    const sections: string[] = Array.isArray(roleRow?.allowed_sections)
      ? roleRow.allowed_sections
      : []

    if (!sections.includes('/admin/empleados')) {
      return {
        ok: false,
        status: 403,
        error: 'Tu rol actual no tiene permisos para gestionar empleados.',
      }
    }
  }

  return {
    ok: true,
    caller: {
      userId: user.id,
      restaurantId: targetRestaurantId,
      isFullAdmin,
      callerClient,
      serviceClient,
    },
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const restaurantId = (body.restaurantId || '').toString().trim()
    const fullName = (body.fullName || '').toString().trim()
    const email = (body.email || '').toString().trim().toLowerCase()
    const password = (body.password || '').toString()
    const phone = (body.phone || '').toString().trim()
    const roleSlug = (body.roleSlug || 'cook').toString().trim().toLowerCase()
    const customRoleId = body.customRoleId ? body.customRoleId.toString().trim() : null

    const authCheck = await authorizeEmployeeManager(request, restaurantId)
    if (!authCheck.ok) {
      return Response.json({ error: authCheck.error }, { status: authCheck.status })
    }
    const { caller } = authCheck

    if (fullName.length < 2) {
      return Response.json({ error: 'Ingresa el nombre y apellido del empleado.' }, { status: 400 })
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return Response.json({ error: 'Ingresa un correo electrónico válido.' }, { status: 400 })
    }
    if (password.length < 6) {
      return Response.json(
        { error: 'La contraseña inicial debe tener al menos 6 caracteres.' },
        { status: 400 }
      )
    }
    if (roleSlug === 'admin' && !caller.isFullAdmin) {
      return Response.json(
        { error: 'Solo un Administrador principal puede asignar el rol de Administrador.' },
        { status: 403 }
      )
    }

    const db = caller.serviceClient || caller.callerClient
    const baseRole = toBaseUserRole(roleSlug)

    // Verificar si ya existe un empleado con ese email en el local
    const { data: existingInLocal } = await db
      .from('profiles')
      .select('id, email')
      .eq('restaurant_id', restaurantId)
      .ilike('email', email)
      .maybeSingle()

    if (existingInLocal) {
      return Response.json(
        { error: 'Ya existe un empleado registrado con ese correo en tu local.' },
        { status: 409 }
      )
    }

    let newUserId: string | null = null
    let requiresEmailConfirmation = false

    const userMetadata = {
      full_name: fullName,
      restaurant_id: restaurantId,
      role: baseRole,
      role_slug: roleSlug,
      custom_role_id: customRoleId,
      phone: phone || null,
    }

    if (caller.serviceClient) {
      // Alta directa confirmada mediante Service Role (sin envío de email de confirmación)
      const { data: created, error: createErr } =
        await caller.serviceClient.auth.admin.createUser({
          email,
          password,
          email_confirm: true,
          user_metadata: userMetadata,
        })

      if (createErr) {
        if (/already|registered|exists/i.test(createErr.message || '')) {
          // Verificar si quedó un usuario huérfano en Auth sin perfil activo
          const { data: usersPage } = await caller.serviceClient.auth.admin.listUsers({
            page: 1,
            perPage: 1000,
          })
          const matchedUser = usersPage?.users?.find(
            (u) => u.email?.toLowerCase() === email
          )
          if (matchedUser) {
            const { data: existingProfile } = await caller.serviceClient
              .from('profiles')
              .select('id, restaurant_id')
              .eq('id', matchedUser.id)
              .maybeSingle()

            if (!existingProfile) {
              await caller.serviceClient.auth.admin.updateUserById(matchedUser.id, {
                password,
                email_confirm: true,
                user_metadata: userMetadata,
              })
              newUserId = matchedUser.id
            } else {
              return Response.json(
                {
                  error:
                    'Ese correo electrónico ya pertenece a otra cuenta activa en ComandApp. Utiliza otro correo.',
                },
                { status: 409 }
              )
            }
          } else {
            return Response.json(
              { error: 'Ese correo electrónico ya está registrado en el sistema.' },
              { status: 409 }
            )
          }
        } else {
          return Response.json(
            { error: createErr.message || 'No se pudo crear la cuenta del empleado.' },
            { status: 400 }
          )
        }
      } else {
        newUserId = created.user?.id || null
      }
    } else {
      // Cliente aislado en servidor (persistSession: false): NUNCA altera ni cierra la sesión del administrador
      const isolatedSignupClient = createStatelessClient()
      const { data: signUpData, error: signUpErr } = await isolatedSignupClient.auth.signUp({
        email,
        password,
        options: {
          data: userMetadata,
        },
      })

      if (signUpErr) {
        if (/already registered|already exists/i.test(signUpErr.message || '')) {
          return Response.json(
            {
              error:
                'Este correo electrónico ya está registrado en ComandApp. Usa otro correo para el empleado.',
            },
            { status: 409 }
          )
        }
        if (/rate limit/i.test(signUpErr.message || '')) {
          return Response.json(
            {
              error:
                'Límite temporal de envíos de correo de Supabase alcanzado. Desactiva "Confirm email" en Supabase Auth -> Providers -> Email o agrega SUPABASE_SERVICE_ROLE_KEY.',
            },
            { status: 429 }
          )
        }
        return Response.json(
          { error: signUpErr.message || 'No se pudo registrar el correo del empleado.' },
          { status: 400 }
        )
      }

      if (
        !signUpData.user ||
        (Array.isArray(signUpData.user.identities) && signUpData.user.identities.length === 0)
      ) {
        return Response.json(
          {
            error:
              'Este correo electrónico ya está registrado en ComandApp. Utiliza otro correo.',
          },
          { status: 409 }
        )
      }

      newUserId = signUpData.user.id
      requiresEmailConfirmation = !signUpData.session
    }

    if (!newUserId) {
      return Response.json(
        { error: 'No se pudo obtener el identificador del nuevo empleado.' },
        { status: 500 }
      )
    }

    // Vincular o actualizar el perfil en public.profiles
    const fullRow = {
      id: newUserId,
      restaurant_id: restaurantId,
      full_name: fullName,
      email,
      phone: phone || null,
      role: baseRole,
      role_slug: roleSlug,
      custom_role_id: customRoleId || null,
      is_active: true,
    }

    const { data: savedProfile, error: upsertErr } = await db
      .from('profiles')
      .upsert(fullRow, { onConflict: 'id' })
      .select('*')
      .single()

    if (upsertErr) {
      if (/column .* does not exist|row-level security/i.test(upsertErr.message || '')) {
        return Response.json(
          {
            error:
              'Falta aplicar la migración SQL de Empleados y Roles en Supabase. Ejecuta el archivo supabase/migration_employees_and_roles.sql en el SQL Editor.',
          },
          { status: 400 }
        )
      }
      return Response.json(
        { error: upsertErr.message || 'No se pudo vincular el perfil del empleado al local.' },
        { status: 400 }
      )
    }

    return Response.json({
      employee: savedProfile,
      requiresEmailConfirmation,
    })
  } catch (err: any) {
    console.error('POST /api/admin/employees error:', err)
    return Response.json(
      { error: err?.message || 'Error interno al crear el empleado.' },
      { status: 500 }
    )
  }
}

export async function PATCH(request: Request) {
  try {
    const body = await request.json()
    const restaurantId = (body.restaurantId || '').toString().trim()
    const employeeId = (body.employeeId || '').toString().trim()

    if (!employeeId) {
      return Response.json({ error: 'Falta el ID del empleado.' }, { status: 400 })
    }

    const authCheck = await authorizeEmployeeManager(request, restaurantId)
    if (!authCheck.ok) {
      return Response.json({ error: authCheck.error }, { status: authCheck.status })
    }
    const { caller } = authCheck
    const db = caller.serviceClient || caller.callerClient

    // Verificar que el empleado pertenezca a este restaurante
    const { data: targetEmp, error: targetErr } = await db
      .from('profiles')
      .select('*')
      .eq('id', employeeId)
      .eq('restaurant_id', restaurantId)
      .maybeSingle()

    if (targetErr || !targetEmp) {
      return Response.json(
        { error: 'El empleado no existe en este restaurante.' },
        { status: 404 }
      )
    }

    const targetSlug = (targetEmp.role_slug || targetEmp.role || '').toString().toLowerCase()
    const targetIsAdmin = targetEmp.role === 'admin' || targetSlug === 'admin'

    if (!caller.isFullAdmin && (targetIsAdmin || body.roleSlug === 'admin')) {
      return Response.json(
        { error: 'Solo un Administrador principal puede modificar cuentas de Administrador.' },
        { status: 403 }
      )
    }

    // Evitar auto-bloqueos accidentales del propio usuario logueado
    if (employeeId === caller.userId) {
      if (body.isActive === false) {
        return Response.json(
          { error: 'No puedes desactivar tu propia cuenta mientras estás conectado.' },
          { status: 400 }
        )
      }
      if (caller.isFullAdmin && body.roleSlug && body.roleSlug !== 'admin') {
        return Response.json(
          { error: 'No puedes quitarte el rol de Administrador a ti mismo.' },
          { status: 400 }
        )
      }
    }

    const updates: Record<string, any> = {}
    if (body.fullName !== undefined) {
      const cleanName = body.fullName.toString().trim()
      if (cleanName.length < 2) {
        return Response.json({ error: 'El nombre del empleado es demasiado corto.' }, { status: 400 })
      }
      updates.full_name = cleanName
    }
    if (body.phone !== undefined) {
      updates.phone = body.phone ? body.phone.toString().trim() : null
    }
    if (body.roleSlug !== undefined) {
      const nextSlug = body.roleSlug.toString().trim().toLowerCase()
      updates.role = toBaseUserRole(nextSlug)
      updates.role_slug = nextSlug
      updates.custom_role_id = body.customRoleId || null
    }
    if (body.isActive !== undefined) {
      updates.is_active = Boolean(body.isActive)
    }

    let updatedRow = targetEmp
    if (Object.keys(updates).length > 0) {
      const { data: saved, error: updErr } = await db
        .from('profiles')
        .update(updates)
        .eq('id', employeeId)
        .eq('restaurant_id', restaurantId)
        .select('*')
        .single()

      if (updErr) {
        if (/column .* does not exist|row-level security/i.test(updErr.message || '')) {
          return Response.json(
            {
              error:
                'Ejecuta primero supabase/migration_employees_and_roles.sql en Supabase para habilitar la edición avanzada de empleados y roles.',
            },
            { status: 400 }
          )
        }
        return Response.json(
          { error: updErr.message || 'No se pudo actualizar el empleado.' },
          { status: 400 }
        )
      }
      updatedRow = saved
    }

    let passwordUpdated = false
    let passwordResetEmailSent = false

    if (body.newPassword && body.newPassword.toString().length > 0) {
      const newPassword = body.newPassword.toString()
      if (newPassword.length < 6) {
        return Response.json(
          { error: 'La nueva contraseña debe tener al menos 6 caracteres.' },
          { status: 400 }
        )
      }
      if (caller.serviceClient) {
        const { error: pwdErr } = await caller.serviceClient.auth.admin.updateUserById(
          employeeId,
          { password: newPassword }
        )
        if (pwdErr) {
          return Response.json(
            { error: pwdErr.message || 'No se pudo cambiar la contraseña.' },
            { status: 400 }
          )
        }
        passwordUpdated = true
      } else if (updatedRow.email) {
        const stateless = createStatelessClient()
        const { error: rstErr } = await stateless.auth.resetPasswordForEmail(updatedRow.email)
        if (!rstErr) {
          passwordResetEmailSent = true
        }
      }
    }

    return Response.json({
      employee: updatedRow,
      passwordUpdated,
      passwordResetEmailSent,
    })
  } catch (err: any) {
    console.error('PATCH /api/admin/employees error:', err)
    return Response.json(
      { error: err?.message || 'Error interno al actualizar el empleado.' },
      { status: 500 }
    )
  }
}

export async function DELETE(request: Request) {
  try {
    const body = await request.json()
    const restaurantId = (body.restaurantId || '').toString().trim()
    const employeeId = (body.employeeId || '').toString().trim()

    if (!employeeId) {
      return Response.json({ error: 'Falta el ID del empleado.' }, { status: 400 })
    }

    const authCheck = await authorizeEmployeeManager(request, restaurantId)
    if (!authCheck.ok) {
      return Response.json({ error: authCheck.error }, { status: authCheck.status })
    }
    const { caller } = authCheck

    if (employeeId === caller.userId) {
      return Response.json(
        { error: 'No puedes eliminar tu propia cuenta de usuario.' },
        { status: 400 }
      )
    }

    const db = caller.serviceClient || caller.callerClient

    const { data: targetEmp } = await db
      .from('profiles')
      .select('id, role, role_slug')
      .eq('id', employeeId)
      .eq('restaurant_id', restaurantId)
      .maybeSingle()

    if (!targetEmp) {
      return Response.json(
        { error: 'El empleado no pertenece a este restaurante.' },
        { status: 404 }
      )
    }

    const targetIsAdmin =
      targetEmp.role === 'admin' ||
      (targetEmp.role_slug || '').toString().toLowerCase() === 'admin'

    if (targetIsAdmin && !caller.isFullAdmin) {
      return Response.json(
        { error: 'Solo un Administrador principal puede eliminar a otro Administrador.' },
        { status: 403 }
      )
    }

    const { error: delProfileErr } = await db
      .from('profiles')
      .delete()
      .eq('id', employeeId)
      .eq('restaurant_id', restaurantId)

    if (delProfileErr) {
      return Response.json(
        {
          error:
            delProfileErr.message ||
            'No se pudo eliminar el perfil. Verifica haber ejecutado supabase/migration_employees_and_roles.sql.',
        },
        { status: 400 }
      )
    }

    // Si hay Service Role Key configurada, eliminar también la credencial de Supabase Auth
    if (caller.serviceClient) {
      await caller.serviceClient.auth.admin.deleteUser(employeeId).catch(() => {})
    }

    return Response.json({ deleted: true })
  } catch (err: any) {
    console.error('DELETE /api/admin/employees error:', err)
    return Response.json(
      { error: err?.message || 'Error interno al eliminar el empleado.' },
      { status: 500 }
    )
  }
}
