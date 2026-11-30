-- 162_rls_storage_hardening.sql
-- Security hardening (FEAT-003). Idempotent and defensive: safe to run more than once and on any
-- tenant. Every step checks that the table, column, function or policy it touches exists and
-- otherwise skips with a RAISE NOTICE instead of failing.
--
-- 1. profiles: a user could UPDATE their own row without WITH CHECK and set rol='admin'
--    (verified in a rolled-back transaction). Adds a guard trigger on the privileged columns
--    (rol, activo, puede_crear_alumno; only those that exist) and a WITH CHECK on the self-update policy.
-- 2. invitations: policy "Anyone can read invitation by code" (USING true) exposed every row,
--    including temp_password, to anon. Dropped; anon loses all table privileges. The setup
--    route now reads invitations with the service role.
-- 3. handle_new_user: trusted raw_user_meta_data->>'rol', which any caller of the public Auth
--    signup endpoint can set (rol='admin'). The existing function is patched in place so it trusts
--    only raw_app_meta_data->>'rol', which only the service role can write.
--    DEPLOY ORDER: ship the application code first (the routes that create professors and
--    students now use auth.admin.createUser with app_metadata.rol), then apply this migration.
-- 4. storage 'content' bucket: any authenticated user could write; the only writers are the
--    admin pages (quienes-somos, sobre-nosotras-imagenes). Writes are limited to admin.
--
-- Apply on every tenant project (pregunta-estrategica via MCP; ctagraduados separately).

-- == 1. profiles ===============================================================
DO $$
DECLARE
  v_conds text[] := ARRAY[]::text[];
  v_col text;
BEGIN
  IF to_regclass('public.profiles') IS NULL THEN
    RAISE NOTICE '162: public.profiles not found, skipping section 1';
    RETURN;
  END IF;
  IF to_regprocedure('public.get_user_rol()') IS NULL THEN
    RAISE NOTICE '162: public.get_user_rol() not found, skipping section 1';
    RETURN;
  END IF;

  FOREACH v_col IN ARRAY ARRAY['rol', 'activo', 'puede_crear_alumno'] LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = v_col) THEN
      v_conds := v_conds || format('NEW.%I IS DISTINCT FROM OLD.%I', v_col, v_col);
    ELSE
      RAISE NOTICE '162: profiles.% not found, not guarded', v_col;
    END IF;
  END LOOP;

  IF array_length(v_conds, 1) IS NOT NULL THEN
    EXECUTE format($f$
      CREATE OR REPLACE FUNCTION public.guard_profiles_privileged_columns()
      RETURNS trigger
      LANGUAGE plpgsql
      SET search_path = public, extensions, pg_temp
      AS $body$
      BEGIN
        -- auth.uid() is null for service_role, the SQL editor and internal jobs: those pass.
        IF auth.uid() IS NOT NULL
           AND (%s)
           AND COALESCE((SELECT public.get_user_rol()::text), '') <> 'admin' THEN
          RAISE EXCEPTION 'Only an admin can change rol, activo or puede_crear_alumno'
            USING ERRCODE = '42501';
        END IF;
        RETURN NEW;
      END;
      $body$;
    $f$, array_to_string(v_conds, ' OR '));
    REVOKE ALL ON FUNCTION public.guard_profiles_privileged_columns() FROM PUBLIC, anon, authenticated;
    GRANT EXECUTE ON FUNCTION public.guard_profiles_privileged_columns() TO service_role;
    DROP TRIGGER IF EXISTS profiles_guard_privileged_columns ON public.profiles;
    CREATE TRIGGER profiles_guard_privileged_columns
      BEFORE UPDATE ON public.profiles
      FOR EACH ROW
      EXECUTE FUNCTION public.guard_profiles_privileged_columns();
  END IF;

  -- Add WITH CHECK only to the existing self-update policy (do not invent a new one).
  IF EXISTS (SELECT 1 FROM pg_policies
             WHERE schemaname = 'public' AND tablename = 'profiles'
               AND policyname = 'Usuario actualiza su propio perfil') THEN
    DROP POLICY "Usuario actualiza su propio perfil" ON public.profiles;
    CREATE POLICY "Usuario actualiza su propio perfil" ON public.profiles
      FOR UPDATE
      USING ((SELECT auth.uid()) = id)
      WITH CHECK ((SELECT auth.uid()) = id);
  ELSE
    RAISE NOTICE '162: policy "Usuario actualiza su propio perfil" not found; the guard trigger still blocks privilege escalation';
  END IF;
END $$;

-- == 2. invitations ============================================================
DO $$
BEGIN
  IF to_regclass('public.invitations') IS NULL THEN
    RAISE NOTICE '162: public.invitations not found, skipping section 2';
    RETURN;
  END IF;
  DROP POLICY IF EXISTS "Anyone can read invitation by code" ON public.invitations;
  IF EXISTS (SELECT 1 FROM pg_policies
             WHERE schemaname = 'public' AND tablename = 'invitations'
               AND policyname = 'Users can update their invitations')
     AND EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'invitations' AND column_name = 'user_id') THEN
    DROP POLICY "Users can update their invitations" ON public.invitations;
    CREATE POLICY "Users can update their invitations" ON public.invitations
      FOR UPDATE
      USING (user_id = auth.uid())
      WITH CHECK (user_id = auth.uid());
  END IF;
  REVOKE ALL ON public.invitations FROM anon;
END $$;

-- == 3. handle_new_user ========================================================
-- Patched in place (keeps the tenant's own body) so only app_metadata can grant a role.
DO $$
DECLARE
  v_oid oid;
  v_def text;
  v_new text;
BEGIN
  SELECT p.oid INTO v_oid
  FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'handle_new_user' AND p.pronargs = 0;
  IF v_oid IS NULL THEN
    RAISE NOTICE '162: public.handle_new_user() not found, skipping section 3';
    RETURN;
  END IF;
  v_def := pg_get_functiondef(v_oid);
  v_new := regexp_replace(v_def, 'raw_user_meta_data\s*->>\s*''rol''', 'raw_app_meta_data->>''rol''', 'g');
  IF v_new = v_def THEN
    RAISE NOTICE '162: handle_new_user does not read raw_user_meta_data rol (already patched or different body); unchanged';
  ELSE
    EXECUTE v_new;
  END IF;
END $$;

-- == 4. storage: content bucket writes -> admin only ===========================
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NULL OR to_regclass('storage.objects') IS NULL THEN
    RAISE NOTICE '162: storage schema not found, skipping section 4';
    RETURN;
  END IF;
  IF to_regprocedure('public.get_user_rol()') IS NULL THEN
    RAISE NOTICE '162: public.get_user_rol() not found, skipping section 4';
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'content') THEN
    RAISE NOTICE '162: bucket content not found, skipping section 4';
    RETURN;
  END IF;
  DROP POLICY IF EXISTS "content_auth_insert" ON storage.objects;
  DROP POLICY IF EXISTS "content_auth_update" ON storage.objects;
  DROP POLICY IF EXISTS "content_auth_delete" ON storage.objects;
  DROP POLICY IF EXISTS "content_admin_insert" ON storage.objects;
  DROP POLICY IF EXISTS "content_admin_update" ON storage.objects;
  DROP POLICY IF EXISTS "content_admin_delete" ON storage.objects;
  CREATE POLICY "content_admin_insert" ON storage.objects
    FOR INSERT TO authenticated
    WITH CHECK (bucket_id = 'content' AND (SELECT public.get_user_rol())::text = 'admin');
  CREATE POLICY "content_admin_update" ON storage.objects
    FOR UPDATE TO authenticated
    USING (bucket_id = 'content' AND (SELECT public.get_user_rol())::text = 'admin')
    WITH CHECK (bucket_id = 'content' AND (SELECT public.get_user_rol())::text = 'admin');
  CREATE POLICY "content_admin_delete" ON storage.objects
    FOR DELETE TO authenticated
    USING (bucket_id = 'content' AND (SELECT public.get_user_rol())::text = 'admin');
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE '162: no privileges on storage.objects policies, skipping section 4 (apply it from the SQL Editor as postgres)';
END $$;
