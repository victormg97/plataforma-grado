-- 162_rls_storage_hardening.sql
-- Security hardening (FEAT-003). Idempotent: safe to run more than once.
--
-- 1. profiles: a user could UPDATE their own row without WITH CHECK and set rol='admin'
--    (verified in a rolled-back transaction). Adds a guard trigger on the privileged columns
--    (rol, activo, puede_crear_alumno) and a WITH CHECK on the self-update policy.
-- 2. invitations: policy "Anyone can read invitation by code" (USING true) exposed every row,
--    including temp_password, to anon. Dropped; anon loses all table privileges. The setup
--    route now reads invitations with the service role.
-- 3. handle_new_user: trusted raw_user_meta_data->>'rol', which any caller of the public Auth
--    signup endpoint can set (rol='admin'). It now trusts only raw_app_meta_data->>'rol',
--    which only the service role can write. Every other signup becomes 'alumno'.
--    DEPLOY ORDER: ship the application code first (the routes that create professors and
--    students now use auth.admin.createUser with app_metadata.rol), then apply this migration.
-- 4. storage 'content' bucket: any authenticated user could write; the only writers are the
--    admin pages (quienes-somos, sobre-nosotras-imagenes). Writes are limited to admin.
--
-- Apply on every tenant project (pregunta-estrategica via MCP; ctagraduados separately).

-- ── 1. profiles ─────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.guard_profiles_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  -- auth.uid() is null for service_role, the SQL editor and internal jobs: those pass.
  IF auth.uid() IS NOT NULL
     AND (
       NEW.rol IS DISTINCT FROM OLD.rol
       OR NEW.activo IS DISTINCT FROM OLD.activo
       OR NEW.puede_crear_alumno IS DISTINCT FROM OLD.puede_crear_alumno
     )
     AND COALESCE((SELECT public.get_user_rol()::text), '') <> 'admin' THEN
    RAISE EXCEPTION 'Only an admin can change rol, activo or puede_crear_alumno'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_profiles_privileged_columns() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_profiles_privileged_columns() TO service_role;

DROP TRIGGER IF EXISTS profiles_guard_privileged_columns ON public.profiles;
CREATE TRIGGER profiles_guard_privileged_columns
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_profiles_privileged_columns();

DO $$
BEGIN
  IF to_regclass('public.profiles') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Usuario actualiza su propio perfil" ON public.profiles;
    CREATE POLICY "Usuario actualiza su propio perfil" ON public.profiles
      FOR UPDATE
      USING ((SELECT auth.uid()) = id)
      WITH CHECK ((SELECT auth.uid()) = id);
  END IF;
END $$;

-- ── 2. invitations ──────────────────────────────────────────────────────────

DO $$
BEGIN
  IF to_regclass('public.invitations') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Anyone can read invitation by code" ON public.invitations;

    DROP POLICY IF EXISTS "Users can update their invitations" ON public.invitations;
    CREATE POLICY "Users can update their invitations" ON public.invitations
      FOR UPDATE
      USING (user_id = auth.uid())
      WITH CHECK (user_id = auth.uid());

    REVOKE ALL ON public.invitations FROM anon;
  END IF;
END $$;

-- ── 3. handle_new_user ──────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_rol text;
  v_rol_final user_rol;
BEGIN
  -- Only app_metadata (writable by the service role only) can grant a role.
  -- raw_user_meta_data is user-editable through the public signup endpoint.
  v_rol := new.raw_app_meta_data->>'rol';

  IF v_rol = 'admin' THEN
    v_rol_final := 'admin'::user_rol;
  ELSIF v_rol = 'profesor' THEN
    v_rol_final := 'profesor'::user_rol;
  ELSIF v_rol = 'lector' THEN
    v_rol_final := 'lector'::user_rol;
  ELSE
    v_rol_final := 'alumno'::user_rol;
  END IF;

  INSERT INTO public.profiles (id, email, nombre, apellido, rol)
  VALUES (
    new.id,
    new.email,
    COALESCE(new.raw_user_meta_data->>'nombre', 'Usuario'),
    COALESCE(new.raw_user_meta_data->>'apellido', ''),
    v_rol_final
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN new;
END;
$function$;

-- ── 4. storage: content bucket writes -> admin only ─────────────────────────

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'content') THEN
    DROP POLICY IF EXISTS "content_auth_insert" ON storage.objects;
    DROP POLICY IF EXISTS "content_auth_update" ON storage.objects;
    DROP POLICY IF EXISTS "content_auth_delete" ON storage.objects;
    DROP POLICY IF EXISTS "content_admin_insert" ON storage.objects;
    DROP POLICY IF EXISTS "content_admin_update" ON storage.objects;
    DROP POLICY IF EXISTS "content_admin_delete" ON storage.objects;

    CREATE POLICY "content_admin_insert" ON storage.objects
      FOR INSERT TO authenticated
      WITH CHECK (bucket_id = 'content' AND (SELECT public.get_user_rol()) = 'admin'::user_rol);

    CREATE POLICY "content_admin_update" ON storage.objects
      FOR UPDATE TO authenticated
      USING (bucket_id = 'content' AND (SELECT public.get_user_rol()) = 'admin'::user_rol)
      WITH CHECK (bucket_id = 'content' AND (SELECT public.get_user_rol()) = 'admin'::user_rol);

    CREATE POLICY "content_admin_delete" ON storage.objects
      FOR DELETE TO authenticated
      USING (bucket_id = 'content' AND (SELECT public.get_user_rol()) = 'admin'::user_rol);
  END IF;
END $$;
