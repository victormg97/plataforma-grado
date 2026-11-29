-- 160_harden_rpc_execute_and_guards.sql
-- FEAT-002 (seguridad). Idempotente: se puede ejecutar varias veces y en cualquier tenant.
--
-- 1) Guard de autorizacion al inicio de get_alumno_prefetch / get_profesor_prefetch /
--    get_lector_prefetch / get_admin_prefetch / admin_pagar_mes_columna. Se inyecta sobre el
--    cuerpo ACTUAL de la funcion (pg_get_functiondef) para no duplicar ni desfasar su logica.
-- 2) REVOKE EXECUTE de anon/PUBLIC en todas las funciones SECURITY DEFINER de public,
--    salvo triggers y funciones usadas por politicas RLS (deben seguir resolviendose).
-- 3) search_path fijo (public) en las SECURITY DEFINER sin search_path.
-- 4) Elimina indice duplicado idx_solicitudes_cambio_horario_orig.
-- 5) auth_rls_initplan: envuelve auth.uid() en (select auth.uid()) en politicas de tablas calientes.

-- (1) Guards ---------------------------------------------------------------------------------
DO $$
DECLARE
  r record;
  v_def text;
  v_pos int;
  v_guard text;
BEGIN
  FOR r IN
    SELECT p.oid, p.proname, x.param, x.admin_only
    FROM pg_proc p
    JOIN (VALUES
      ('get_alumno_prefetch',     'p_alumno_id',   false),
      ('get_profesor_prefetch',   'p_profesor_id', false),
      ('get_lector_prefetch',     'p_lector_id',   false),
      ('get_admin_prefetch',      NULL,            true),
      ('admin_pagar_mes_columna', NULL,            true)
    ) AS x(fname, param, admin_only) ON x.fname = p.proname
    WHERE p.pronamespace = 'public'::regnamespace
  LOOP
    v_def := pg_get_functiondef(r.oid);
    IF strpos(v_def, 'guard:fn160') > 0 THEN
      CONTINUE; -- ya protegida
    END IF;

    IF r.admin_only THEN
      v_guard := '  -- guard:fn160 (solo admin o service_role)' || E'\n'
        || '  IF NOT (coalesce(auth.role(), '''') = ''service_role'' OR public.get_user_rol()::text = ''admin'') THEN' || E'\n'
        || '    RAISE EXCEPTION ''forbidden'' USING ERRCODE = ''42501'';' || E'\n'
        || '  END IF;' || E'\n';
    ELSE
      v_guard := '  -- guard:fn160 (propio usuario, admin o service_role)' || E'\n'
        || '  IF NOT (coalesce(auth.role(), '''') = ''service_role'' OR ' || r.param || ' IS NOT DISTINCT FROM auth.uid() OR public.get_user_rol()::text = ''admin'') THEN' || E'\n'
        || '    RAISE EXCEPTION ''forbidden'' USING ERRCODE = ''42501'';' || E'\n'
        || '  END IF;' || E'\n';
    END IF;

    v_pos := strpos(v_def, E'\nBEGIN\n');
    IF v_pos = 0 THEN
      RAISE EXCEPTION 'no se encontro BEGIN en %', r.proname;
    END IF;
    v_def := left(v_def, v_pos + 6) || v_guard || substr(v_def, v_pos + 7);
    EXECUTE v_def;
  END LOOP;
END $$;

-- (3) search_path fijo en SECURITY DEFINER de public sin search_path -------------------------
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.prosecdef
      AND (p.proconfig IS NULL
           OR NOT EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c LIKE 'search_path=%'))
  LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path = public', r.sig);
  END LOOP;
END $$;

-- (2) EXECUTE solo para authenticated / service_role ----------------------------------------
-- Excluye triggers y funciones referenciadas por politicas RLS (get_user_rol, etc.).
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.prosecdef
      AND p.prorettype <> 'trigger'::regtype
      AND NOT EXISTS (
        SELECT 1
        FROM pg_policy pol
        WHERE coalesce(pg_get_expr(pol.polqual, pol.polrelid), '') LIKE '%' || p.proname || '(%'
           OR coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid), '') LIKE '%' || p.proname || '(%'
      )
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', r.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', r.sig);
  END LOOP;
END $$;

-- (4) Indice duplicado ------------------------------------------------------------------------
DROP INDEX IF EXISTS public.idx_solicitudes_cambio_horario_orig;

-- (5) auth_rls_initplan: auth.uid() -> (select auth.uid()) en tablas calientes ----------------
DO $$
DECLARE
  r record;
  v_q text;
  v_w text;
BEGIN
  FOR r IN
    SELECT pol.polname, c.relname,
           pg_get_expr(pol.polqual, pol.polrelid) AS q,
           pg_get_expr(pol.polwithcheck, pol.polrelid) AS w
    FROM pg_policy pol
    JOIN pg_class c ON c.oid = pol.polrelid
    WHERE c.relnamespace = 'public'::regnamespace
      AND c.relname IN ('profiles', 'alumnos_extra', 'notificaciones', 'horarios', 'asistencia',
                        'pagos', 'user_recursos_preferences', 'solicitudes_cambio_horario',
                        'programas_clases', 'asignaciones_programa', 'notas_alumno', 'notas_clase')
  LOOP
    v_q := r.q;
    v_w := r.w;
    IF v_q IS NOT NULL AND v_q ~ '(?<!SELECT )auth\.uid\(\)' THEN
      v_q := regexp_replace(v_q, '(?<!SELECT )auth\.uid\(\)', '(select auth.uid())', 'g');
      EXECUTE format('ALTER POLICY %I ON public.%I USING (%s)', r.polname, r.relname, v_q);
    END IF;
    IF v_w IS NOT NULL AND v_w ~ '(?<!SELECT )auth\.uid\(\)' THEN
      v_w := regexp_replace(v_w, '(?<!SELECT )auth\.uid\(\)', '(select auth.uid())', 'g');
      EXECUTE format('ALTER POLICY %I ON public.%I WITH CHECK (%s)', r.polname, r.relname, v_w);
    END IF;
  END LOOP;
END $$;
