-- =================================================================================
-- MIGRACIÓN: GESTIÓN DE EMPLEADOS Y GESTOR DINÁMICO DE ROLES Y PERMISOS (MULTI-TENANT)
-- Ejecutar en Supabase -> SQL Editor -> New Query -> Run
-- =================================================================================

-- 1. Crear tabla de Roles y Permisos por Restaurante (Multi-Tenant)
CREATE TABLE IF NOT EXISTS public.restaurant_roles (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  restaurant_id UUID REFERENCES public.restaurants(id) ON DELETE CASCADE NOT NULL,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  color TEXT DEFAULT '#e59324',
  allowed_sections TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  is_system BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
  UNIQUE(restaurant_id, slug)
);

CREATE INDEX IF NOT EXISTS idx_restaurant_roles_restaurant_slug
  ON public.restaurant_roles(restaurant_id, slug);

-- 2. Proteger a nivel de base de datos que el rol 'admin' siempre conserve acceso total
CREATE OR REPLACE FUNCTION public.enforce_admin_role_integrity()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.slug = 'admin' AND EXISTS (SELECT 1 FROM public.restaurants WHERE id = OLD.restaurant_id) THEN
      RAISE EXCEPTION 'El rol Administrador es del sistema y no puede eliminarse.';
    END IF;
    RETURN OLD;
  END IF;

  IF NEW.slug = 'admin' THEN
    NEW.is_system := true;
    NEW.allowed_sections := ARRAY[
      '/admin',
      '/admin/pos',
      '/admin/cocina',
      '/admin/productos',
      '/admin/inventario',
      '/admin/empleados',
      '/admin/configuracion'
    ];
  END IF;

  NEW.updated_at := timezone('utc'::text, now());
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_enforce_admin_role_integrity ON public.restaurant_roles;
CREATE TRIGGER trg_enforce_admin_role_integrity
BEFORE INSERT OR UPDATE OR DELETE ON public.restaurant_roles
FOR EACH ROW EXECUTE FUNCTION public.enforce_admin_role_integrity();

-- 3. Sembrar los 3 roles base (admin, seller, cook) para todos los restaurantes actuales
INSERT INTO public.restaurant_roles (restaurant_id, slug, name, description, color, allowed_sections, is_system)
SELECT
  r.id,
  'admin',
  'Administrador',
  'Control total del restaurante, finanzas, equipo, menú y configuración.',
  '#e59324',
  ARRAY['/admin', '/admin/pos', '/admin/cocina', '/admin/productos', '/admin/inventario', '/admin/empleados', '/admin/configuracion'],
  true
FROM public.restaurants r
ON CONFLICT (restaurant_id, slug) DO NOTHING;

INSERT INTO public.restaurant_roles (restaurant_id, slug, name, description, color, allowed_sections, is_system)
SELECT
  r.id,
  'seller',
  'Ventas / POS',
  'Atención en mostrador, cobro rápido y seguimiento de cocina.',
  '#3b82f6',
  ARRAY['/admin/pos', '/admin/cocina'],
  true
FROM public.restaurants r
ON CONFLICT (restaurant_id, slug) DO NOTHING;

INSERT INTO public.restaurant_roles (restaurant_id, slug, name, description, color, allowed_sections, is_system)
SELECT
  r.id,
  'cook',
  'Cocinero',
  'Preparación y despacho de comandas en tiempo real.',
  '#f97316',
  ARRAY['/admin/cocina'],
  true
FROM public.restaurants r
ON CONFLICT (restaurant_id, slug) DO NOTHING;

-- 4. Sembrar automáticamente los roles base cada vez que se cree un nuevo restaurante
CREATE OR REPLACE FUNCTION public.seed_default_roles_for_restaurant()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.restaurant_roles (restaurant_id, slug, name, description, color, allowed_sections, is_system)
  VALUES
    (
      NEW.id,
      'admin',
      'Administrador',
      'Control total del restaurante, finanzas, equipo, menú y configuración.',
      '#e59324',
      ARRAY['/admin', '/admin/pos', '/admin/cocina', '/admin/productos', '/admin/inventario', '/admin/empleados', '/admin/configuracion'],
      true
    ),
    (
      NEW.id,
      'seller',
      'Ventas / POS',
      'Atención en mostrador, cobro rápido y seguimiento de cocina.',
      '#3b82f6',
      ARRAY['/admin/pos', '/admin/cocina'],
      true
    ),
    (
      NEW.id,
      'cook',
      'Cocinero',
      'Preparación y despacho de comandas en tiempo real.',
      '#f97316',
      ARRAY['/admin/cocina'],
      true
    )
  ON CONFLICT (restaurant_id, slug) DO NOTHING;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_seed_default_roles_for_restaurant ON public.restaurants;
CREATE TRIGGER trg_seed_default_roles_for_restaurant
AFTER INSERT ON public.restaurants
FOR EACH ROW EXECUTE FUNCTION public.seed_default_roles_for_restaurant();

-- 5. Extender public.profiles manteniendo 100% de compatibilidad con usuarios actuales
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS email TEXT,
  ADD COLUMN IF NOT EXISTS role_slug TEXT,
  ADD COLUMN IF NOT EXISTS custom_role_id UUID REFERENCES public.restaurant_roles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS idx_profiles_restaurant_id ON public.profiles(restaurant_id);
CREATE INDEX IF NOT EXISTS idx_profiles_restaurant_role_slug ON public.profiles(restaurant_id, role_slug);

-- Completar role_slug y email para los perfiles ya existentes
UPDATE public.profiles
SET role_slug = role::text
WHERE role_slug IS NULL;

DO $$
BEGIN
  UPDATE public.profiles p
  SET email = lower(u.email)
  FROM auth.users u
  WHERE p.id = u.id
    AND (p.email IS NULL OR p.email = '');
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

-- 6. Trigger opcional en auth.users para vincular automáticamente metadata de empleados nuevos
CREATE OR REPLACE FUNCTION public.handle_new_employee_user()
RETURNS TRIGGER AS $$
DECLARE
  v_rest_id UUID;
  v_role_text TEXT;
  v_enum_role public.user_role;
  v_custom_role_id UUID;
BEGIN
  IF NEW.raw_user_meta_data IS NULL OR (NEW.raw_user_meta_data->>'restaurant_id') IS NULL THEN
    RETURN NEW;
  END IF;

  v_rest_id := (NEW.raw_user_meta_data->>'restaurant_id')::UUID;
  IF NOT EXISTS (SELECT 1 FROM public.restaurants WHERE id = v_rest_id) THEN
    RETURN NEW;
  END IF;

  v_role_text := COALESCE(NULLIF(NEW.raw_user_meta_data->>'role_slug', ''), NULLIF(NEW.raw_user_meta_data->>'role', ''), 'cook');
  IF v_role_text = 'admin' THEN
    v_enum_role := 'admin';
  ELSIF v_role_text = 'cook' THEN
    v_enum_role := 'cook';
  ELSE
    v_enum_role := 'seller';
  END IF;

  BEGIN
    IF NULLIF(NEW.raw_user_meta_data->>'custom_role_id', '') IS NOT NULL THEN
      v_custom_role_id := (NEW.raw_user_meta_data->>'custom_role_id')::UUID;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_custom_role_id := NULL;
  END;

  INSERT INTO public.profiles (
    id,
    restaurant_id,
    full_name,
    email,
    phone,
    role,
    role_slug,
    custom_role_id,
    is_active
  ) VALUES (
    NEW.id,
    v_rest_id,
    COALESCE(NULLIF(NEW.raw_user_meta_data->>'full_name', ''), split_part(NEW.email, '@', 1)),
    lower(NEW.email),
    NULLIF(NEW.raw_user_meta_data->>'phone', ''),
    v_enum_role,
    lower(v_role_text),
    v_custom_role_id,
    true
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DO $$
BEGIN
  DROP TRIGGER IF EXISTS on_auth_employee_created ON auth.users;
  CREATE TRIGGER on_auth_employee_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_employee_user();
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

-- 7. Funciones de Seguridad RLS Multi-Tenant con Permisos Dinámicos por Sección
CREATE OR REPLACE FUNCTION public.get_auth_role()
RETURNS public.user_role AS $$
  SELECT role FROM public.profiles WHERE id = auth.uid() AND COALESCE(is_active, true) = true;
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.get_auth_restaurant_id()
RETURNS UUID AS $$
  SELECT restaurant_id FROM public.profiles WHERE id = auth.uid() AND COALESCE(is_active, true) = true;
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.has_section_permission(p_section TEXT)
RETURNS BOOLEAN AS $$
DECLARE
  v_profile RECORD;
  v_sections TEXT[];
BEGIN
  SELECT
    restaurant_id,
    role,
    lower(COALESCE(role_slug, role::text)) AS effective_slug,
    custom_role_id,
    COALESCE(is_active, true) AS is_active
  INTO v_profile
  FROM public.profiles
  WHERE id = auth.uid();

  IF NOT FOUND OR NOT v_profile.is_active OR v_profile.role = 'customer' THEN
    RETURN FALSE;
  END IF;

  -- El rol 'admin' siempre conserva acceso total
  IF v_profile.role = 'admin' OR v_profile.effective_slug = 'admin' THEN
    RETURN TRUE;
  END IF;

  SELECT rr.allowed_sections
  INTO v_sections
  FROM public.restaurant_roles rr
  WHERE rr.restaurant_id = v_profile.restaurant_id
    AND (
      (v_profile.custom_role_id IS NOT NULL AND rr.id = v_profile.custom_role_id)
      OR rr.slug = v_profile.effective_slug
    )
  LIMIT 1;

  IF FOUND THEN
    RETURN p_section = ANY(v_sections);
  END IF;

  -- Fallback por defecto
  IF v_profile.effective_slug = 'seller' THEN
    RETURN p_section IN ('/admin/pos', '/admin/cocina');
  ELSIF v_profile.effective_slug = 'cook' THEN
    RETURN p_section IN ('/admin/cocina');
  END IF;

  RETURN FALSE;
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public;

-- 8. Activar RLS y configurar Políticas Multi-Tenant
ALTER TABLE public.restaurant_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_movements ENABLE ROW LEVEL SECURITY;

-- RESTAURANT_ROLES: Todo el personal activo del local puede leer los roles de su local;
-- quienes tengan acceso a '/admin/empleados' (incluyendo admin) pueden crearlos/editarlos/borrarlos.
DROP POLICY IF EXISTS "Staff can read restaurant roles" ON public.restaurant_roles;
CREATE POLICY "Staff can read restaurant roles"
ON public.restaurant_roles FOR SELECT
USING (restaurant_id = public.get_auth_restaurant_id());

DROP POLICY IF EXISTS "Managers can manage restaurant roles" ON public.restaurant_roles;
CREATE POLICY "Managers can manage restaurant roles"
ON public.restaurant_roles FOR ALL
USING (
  restaurant_id = public.get_auth_restaurant_id()
  AND public.has_section_permission('/admin/empleados')
)
WITH CHECK (
  restaurant_id = public.get_auth_restaurant_id()
  AND public.has_section_permission('/admin/empleados')
);

-- PROFILES: Cada usuario lee su propio perfil (para validar sesión/estado), y quienes gestionan
-- empleados pueden listar, crear, editar y eliminar empleados de su propio restaurant_id.
DROP POLICY IF EXISTS "Allow read profiles" ON public.profiles;
DROP POLICY IF EXISTS "Users can read their own profile" ON public.profiles;
DROP POLICY IF EXISTS "Admins can view all profiles of their restaurant" ON public.profiles;
DROP POLICY IF EXISTS "Users can update their own profile" ON public.profiles;
DROP POLICY IF EXISTS "Managers can insert restaurant profiles" ON public.profiles;
DROP POLICY IF EXISTS "Managers can update restaurant profiles" ON public.profiles;
DROP POLICY IF EXISTS "Managers can delete restaurant profiles" ON public.profiles;

CREATE POLICY "Users can read their own profile"
ON public.profiles FOR SELECT
USING (
  id = auth.uid()
  OR (
    restaurant_id = public.get_auth_restaurant_id()
    AND public.has_section_permission('/admin/empleados')
  )
);

CREATE POLICY "Managers can insert restaurant profiles"
ON public.profiles FOR INSERT
WITH CHECK (
  id = auth.uid()
  OR (
    restaurant_id = public.get_auth_restaurant_id()
    AND public.has_section_permission('/admin/empleados')
  )
);

CREATE POLICY "Managers can update restaurant profiles"
ON public.profiles FOR UPDATE
USING (
  id = auth.uid()
  OR (
    restaurant_id = public.get_auth_restaurant_id()
    AND public.has_section_permission('/admin/empleados')
  )
)
WITH CHECK (
  id = auth.uid()
  OR (
    restaurant_id = public.get_auth_restaurant_id()
    AND public.has_section_permission('/admin/empleados')
  )
);

CREATE POLICY "Managers can delete restaurant profiles"
ON public.profiles FOR DELETE
USING (
  id <> auth.uid()
  AND restaurant_id = public.get_auth_restaurant_id()
  AND public.has_section_permission('/admin/empleados')
);

-- RESTAURANTS: Lectura pública (tienda online); edición según permiso '/admin/configuracion'
DROP POLICY IF EXISTS "Public can read restaurants" ON public.restaurants;
CREATE POLICY "Public can read restaurants"
ON public.restaurants FOR SELECT
USING (true);

DROP POLICY IF EXISTS "Allow update restaurants" ON public.restaurants;
DROP POLICY IF EXISTS "Users can update their own restaurant" ON public.restaurants;
DROP POLICY IF EXISTS "Admins can update their restaurant" ON public.restaurants;
CREATE POLICY "Admins can update their restaurant"
ON public.restaurants FOR UPDATE
USING (
  id = public.get_auth_restaurant_id()
  AND public.has_section_permission('/admin/configuracion')
)
WITH CHECK (
  id = public.get_auth_restaurant_id()
  AND public.has_section_permission('/admin/configuracion')
);

-- PRODUCTS: Lectura pública (tienda online); gestión según permiso '/admin/productos'
DROP POLICY IF EXISTS "Public can read products" ON public.products;
CREATE POLICY "Public can read products"
ON public.products FOR SELECT
USING (true);

DROP POLICY IF EXISTS "Allow manage products" ON public.products;
DROP POLICY IF EXISTS "Admins can manage products" ON public.products;
CREATE POLICY "Admins can manage products"
ON public.products FOR ALL
USING (
  restaurant_id = public.get_auth_restaurant_id()
  AND public.has_section_permission('/admin/productos')
)
WITH CHECK (
  restaurant_id = public.get_auth_restaurant_id()
  AND public.has_section_permission('/admin/productos')
);

-- INVENTORY_ITEMS & INVENTORY_MOVEMENTS:
-- Lectura para personal del local (y consulta de recetas); escritura para quienes tengan '/admin/inventario' o descuenten stock por venta.
DROP POLICY IF EXISTS "Allow manage inventory_items" ON public.inventory_items;
DROP POLICY IF EXISTS "Staff can read inventory" ON public.inventory_items;
DROP POLICY IF EXISTS "Admins can manage inventory" ON public.inventory_items;
DROP POLICY IF EXISTS "Public can read inventory for stock deduction" ON public.inventory_items;
DROP POLICY IF EXISTS "Staff with inventory permission can manage inventory" ON public.inventory_items;

CREATE POLICY "Staff can read inventory"
ON public.inventory_items FOR SELECT
USING (true);

CREATE POLICY "Staff with inventory permission can manage inventory"
ON public.inventory_items FOR ALL
USING (
  restaurant_id = public.get_auth_restaurant_id()
  AND (
    public.has_section_permission('/admin/inventario')
    OR public.has_section_permission('/admin/pos')
    OR public.has_section_permission('/admin/productos')
  )
)
WITH CHECK (
  restaurant_id = public.get_auth_restaurant_id()
  AND (
    public.has_section_permission('/admin/inventario')
    OR public.has_section_permission('/admin/pos')
    OR public.has_section_permission('/admin/productos')
  )
);

DROP POLICY IF EXISTS "Staff can read inventory movements" ON public.inventory_movements;
DROP POLICY IF EXISTS "Admins can manage inventory movements" ON public.inventory_movements;
DROP POLICY IF EXISTS "Staff with inventory permission can manage movements" ON public.inventory_movements;

CREATE POLICY "Staff can read inventory movements"
ON public.inventory_movements FOR SELECT
USING (
  item_id IN (
    SELECT id FROM public.inventory_items
    WHERE restaurant_id = public.get_auth_restaurant_id()
  )
);

CREATE POLICY "Staff with inventory permission can manage movements"
ON public.inventory_movements FOR ALL
USING (
  item_id IN (
    SELECT id FROM public.inventory_items
    WHERE restaurant_id = public.get_auth_restaurant_id()
  )
  AND (
    public.has_section_permission('/admin/inventario')
    OR public.has_section_permission('/admin/pos')
  )
)
WITH CHECK (
  item_id IN (
    SELECT id FROM public.inventory_items
    WHERE restaurant_id = public.get_auth_restaurant_id()
  )
  AND (
    public.has_section_permission('/admin/inventario')
    OR public.has_section_permission('/admin/pos')
  )
);

-- 9. Actualizar políticas de product_ingredients (si la tabla existe) para respetar '/admin/productos'
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'product_ingredients'
  ) THEN
    EXECUTE 'DROP POLICY IF EXISTS "Users can manage their product ingredients" ON public.product_ingredients';
    EXECUTE 'CREATE POLICY "Users can manage their product ingredients" ON public.product_ingredients FOR ALL USING (restaurant_id = public.get_auth_restaurant_id() AND public.has_section_permission(''/admin/productos'')) WITH CHECK (restaurant_id = public.get_auth_restaurant_id() AND public.has_section_permission(''/admin/productos''))';
  END IF;
END $$;

-- 10. Habilitar Supabase Realtime para sincronizar cambios de roles y empleados al instante
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.restaurant_roles;
EXCEPTION WHEN duplicate_object THEN
  NULL;
WHEN OTHERS THEN
  NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.profiles;
EXCEPTION WHEN duplicate_object THEN
  NULL;
WHEN OTHERS THEN
  NULL;
END $$;
