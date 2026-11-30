-- 161_harden_remaining_rpcs.sql
-- FEAT-002 (seguridad, parte 2). Idempotente: se puede ejecutar varias veces y en cualquier tenant.
-- Las funciones o tablas que un tenant no tenga se omiten sin error.
--
-- Aplicada en: (pendiente; el paso apply-migrations la aplica en pregunta-estrategica via MCP.
--   Otros tenants, p.ej. ctagraduados, deben ejecutar este mismo archivo por separado.)
--
-- 1) Guards de autorizacion (42501) en RPCs SECURITY DEFINER que no tenian ninguno:
--      get_alumno_dashboard, get_profesor_dashboard   -> propio usuario o admin
--      get_alumnos_admin, get_pagos_mes, get_admin_stats,
--      get_lectores_admin, get_profesores_admin        -> solo admin
--      get_alumnos_profesor                            -> profesor (id propio) o admin
--      get_notas_clase                                 -> admin o participante de la clase (incluye profesores de comision)
--      propagate_folder_permissions                    -> admin o profesor creador de la carpeta
--    service_role siempre pasa. Las firmas no cambian.
--    Funciones plpgsql: el guard se inyecta sobre el cuerpo actual (pg_get_functiondef), como en 160.
--    Funciones LANGUAGE sql: la original se renombra a _fn161_<nombre> (EXECUTE solo service_role)
--    y se crea un wrapper plpgsql con la misma firma que valida y delega.
-- 2) Funciones de trigger SECURITY DEFINER: REVOKE EXECUTE de PUBLIC, anon, authenticated.
-- 3) Funciones internas (no se llaman via .rpc desde la app; solo desde otras funciones o admin client):
--    REVOKE EXECUTE de PUBLIC, anon, authenticated. Se omite cualquiera referenciada por una politica RLS
--    o por el cuerpo de una funcion que NO sea SECURITY DEFINER (se ejecutaria con el rol del usuario).
-- 4) Funciones usadas por politicas RLS: se quita solo PUBLIC; anon/authenticated se conservan explicitos.
-- 5) search_path = public, extensions, pg_temp en funciones de public sin search_path (advisor
--    function_search_path_mutable). Incluye extensions para que unaccent/pg_trgm/crypt sin calificar sigan resolviendo.
-- 6) game_quiz_category_settings (RLS sin politicas): COMMENT + politica explicita de denegacion.
--
-- Rollback: para cada wrapper de (1): DROP FUNCTION public.<nombre>(<args>);
--   ALTER FUNCTION public._fn161_<nombre>(<args>) RENAME TO <nombre>; y GRANT EXECUTE ... TO authenticated.
--   Para (2)-(4): GRANT EXECUTE ON FUNCTION ... TO authenticated (y anon donde corresponda).
--   Para (6): DROP POLICY deny_all_client_access ON public.game_quiz_category_settings.

-- (1) Guards ---------------------------------------------------------------------------------
DO $$
DECLARE
  r record;
  v_def text;
  v_guard text;
  v_cond text;
  v_impl text;
  v_args text;
  v_names text;
  v_call text;
  v_vol text;
  v_ident text;
  v_is_set boolean;
  v_extra text;
BEGIN
  FOR r IN
    SELECT p.oid, p.proname, l.lanname, p.provolatile, p.proretset, x.cond
    FROM pg_proc p
    JOIN pg_language l ON l.oid = p.prolang
    JOIN (VALUES
      ('get_alumno_dashboard',  'auth.uid() IS NOT NULL AND (p_alumno_id = auth.uid() OR public.get_user_rol()::text = ''admin'')'),
      ('get_profesor_dashboard','auth.uid() IS NOT NULL AND (p_profesor_id = auth.uid() OR public.get_user_rol()::text = ''admin'')'),
      ('get_alumnos_admin',     'auth.uid() IS NOT NULL AND public.get_user_rol()::text = ''admin'''),
      ('get_pagos_mes',         'auth.uid() IS NOT NULL AND public.get_user_rol()::text = ''admin'''),
      ('get_admin_stats',       'auth.uid() IS NOT NULL AND public.get_user_rol()::text = ''admin'''),
      ('get_lectores_admin',    'auth.uid() IS NOT NULL AND public.get_user_rol()::text = ''admin'''),
      ('get_profesores_admin',  'auth.uid() IS NOT NULL AND public.get_user_rol()::text = ''admin'''),
      ('get_alumnos_profesor',  'auth.uid() IS NOT NULL AND (public.get_user_rol()::text = ''admin'' OR (public.get_user_rol()::text = ''profesor'' AND p_profesor_id = auth.uid()))'),
      ('get_notas_clase',       'auth.uid() IS NOT NULL AND (public.get_user_rol()::text = ''admin'' OR EXISTS (SELECT 1 FROM public.horarios h WHERE h.id = p_horario_id AND (h.profesor_id = auth.uid() OR h.alumno_id = auth.uid())) OR /*EXTRA*/EXISTS (SELECT 1 FROM public.asistencia a WHERE a.horario_id = p_horario_id AND a.alumno_id = auth.uid()))'),
      ('propagate_folder_permissions', 'auth.uid() IS NOT NULL AND (public.get_user_rol()::text = ''admin'' OR (public.get_user_rol()::text = ''profesor'' AND EXISTS (SELECT 1 FROM public.carpetas_recursos c WHERE c.id = p_folder_id AND c.creada_por = auth.uid())))')
    ) AS x(fname, cond) ON x.fname = p.proname
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.prosecdef
  LOOP
    v_def := pg_get_functiondef(r.oid);
    IF strpos(v_def, 'guard:fn161') > 0 THEN
      CONTINUE; -- ya protegida
    END IF;
    v_cond := r.cond;
    IF r.proname = 'get_notas_clase' THEN
      -- Profesores de la comision / evaluacion de una simulacion tambien participan de la clase.
      v_extra := '';
      IF to_regclass('public.simulacion_comision') IS NOT NULL THEN
        v_extra := v_extra || 'EXISTS (SELECT 1 FROM public.simulacion_comision sc WHERE sc.horario_id = p_horario_id AND sc.profesor_id = auth.uid()) OR ';
      END IF;
      IF to_regclass('public.simulacion_evaluaciones') IS NOT NULL THEN
        v_extra := v_extra || 'EXISTS (SELECT 1 FROM public.simulacion_evaluaciones se WHERE se.horario_id = p_horario_id AND se.profesor_id = auth.uid()) OR ';
      END IF;
      v_cond := replace(v_cond, '/*EXTRA*/', v_extra);
    END IF;
    BEGIN
    v_guard := '  -- guard:fn161' || E'\n'
      || '  IF NOT coalesce(coalesce(auth.role(), '''') = ''service_role'' OR (' || v_cond || '), false) THEN' || E'\n'
      || '    RAISE EXCEPTION ''forbidden'' USING ERRCODE = ''42501'';' || E'\n'
      || '  END IF;' || E'\n';

    IF r.lanname = 'plpgsql' THEN
      -- Inyecta el guard justo despues del primer BEGIN de nivel superior.
      IF v_def !~ E'\nBEGIN\\s*\n' THEN
        RAISE EXCEPTION 'no se encontro BEGIN en %', r.proname;
      END IF;
      v_def := regexp_replace(v_def, E'(\nBEGIN\\s*\n)', E'\\1' || replace(v_guard, E'\\', E'\\\\'));
      EXECUTE v_def;
    ELSIF r.lanname = 'sql' THEN
      -- Renombra la original y crea un wrapper plpgsql con la misma firma.
      v_impl := '_fn161_' || r.proname;
      v_ident := pg_get_function_identity_arguments(r.oid);
      v_args := pg_get_function_arguments(r.oid);
      v_is_set := r.proretset;
      SELECT string_agg(quote_ident(n), ', ' ORDER BY ord)
        INTO v_names
        FROM (SELECT u.n, u.ord FROM pg_proc q, unnest(q.proargnames) WITH ORDINALITY AS u(n, ord)
              WHERE q.oid = r.oid AND u.n <> ''
                AND (q.proargmodes IS NULL OR q.proargmodes[u.ord] IN ('i', 'b', 'v'))) s;
      v_call := format('public.%I(%s)', v_impl, coalesce(v_names, ''));
      v_vol := CASE r.provolatile WHEN 's' THEN 'STABLE' WHEN 'i' THEN 'IMMUTABLE' ELSE 'VOLATILE' END;

      EXECUTE format('ALTER FUNCTION public.%I(%s) RENAME TO %I', r.proname, v_ident, v_impl);
      EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC, anon, authenticated', v_impl, v_ident);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO service_role', v_impl, v_ident);
      EXECUTE format(
        'CREATE FUNCTION public.%I(%s) RETURNS %s LANGUAGE plpgsql %s SECURITY DEFINER SET search_path = public, extensions, pg_temp AS %L',
        r.proname, v_args, pg_get_function_result(r.oid), v_vol,
        E'\n#variable_conflict use_column\nBEGIN\n' || v_guard
          || CASE WHEN v_is_set THEN '  RETURN QUERY SELECT * FROM ' || v_call || E';\n'
                  ELSE '  RETURN ' || v_call || E';\n' END
          || 'END;' || E'\n');
      EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC, anon', r.proname, v_ident);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO authenticated, service_role', r.proname, v_ident);
    END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING '161: guard no aplicado a % (%: %)', r.proname, SQLSTATE, SQLERRM;
    END;
  END LOOP;
END $$;

-- (2) Funciones de trigger SECURITY DEFINER: no deben ser invocables via /rest/v1/rpc ----------
-- (un trigger no necesita EXECUTE del rol que dispara el evento)
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.prosecdef
      AND p.prorettype = 'trigger'::regtype
  LOOP
    BEGIN
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', r.sig);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.sig);
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE '161: revoke omitido para % (%)', r.sig, SQLERRM;
    END;
  END LOOP;
END $$;

-- (3) Funciones internas: solo otras funciones SECURITY DEFINER, cron o service_role ---------
-- Se omite cualquiera que una politica RLS, una funcion SECURITY INVOKER (incluye triggers), una vista,
-- un DEFAULT de columna, un CHECK, un indice o un trigger invoque (RAISE NOTICE y se deja como esta).
DO $$
DECLARE
  r record;
BEGIN
  -- Avisa de las funciones que se dejan sin revocar por tener dependientes no-funcion.
  FOR r IN
    SELECT DISTINCT p.oid::regprocedure AS sig, d.classid::regclass::text AS dep_kind
    FROM pg_proc p
    JOIN pg_depend d ON d.refclassid = 'pg_proc'::regclass AND d.refobjid = p.oid AND d.deptype = 'n'
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.prosecdef
      AND p.proname = ANY (ARRAY[
        'award_badge', 'consume_life', 'apply_streak', 'badge_criteria_met', 'build_weekly_case_payload',
        'compute_user_level', 'evaluate_badges_for_challenge', 'evaluate_badges_for_event',
        'evaluate_badges_for_streak', 'evaluate_badges_for_user', 'evaluate_challenges_for_event',
        'select_daily_question', 'get_all_quiz_categories', 'get_monthly_ranking', 'get_my_ranking_position',
        'get_recent_achievements', 'player_has_life', 'player_is_banned', 'regen_and_get_lives',
        'count_recursos_in_folder', 'cedulario_es_colaborador', 'cedulario_es_creador', 'es_alumno_propio',
        'seguimiento_alumno_valido', 'cedulario_tiene_asignaciones', 'materia_puede_editar',
        'seg_asignacion_alumno', 'get_admin_init_data', 'get_is_prueba_locked', 'apply_referral_code',
        'assign_user_referral_code', 'autocancelar_clases_pendientes', 'answer_daily_question',
        'submit_quiz', 'submit_weekly_case_answer'
      ])
      AND d.classid IN ('pg_rewrite'::regclass, 'pg_attrdef'::regclass, 'pg_constraint'::regclass,
                        'pg_class'::regclass, 'pg_trigger'::regclass)
  LOOP
    RAISE NOTICE '161: % se omite del REVOKE (la usa un objeto de tipo %: vista, default, CHECK, indice o trigger)', r.sig, r.dep_kind;
  END LOOP;
  FOR r IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.prosecdef
      AND p.prorettype <> 'trigger'::regtype
      AND p.proname = ANY (ARRAY[
        'award_badge', 'consume_life', 'apply_streak', 'badge_criteria_met', 'build_weekly_case_payload',
        'compute_user_level', 'evaluate_badges_for_challenge', 'evaluate_badges_for_event',
        'evaluate_badges_for_streak', 'evaluate_badges_for_user', 'evaluate_challenges_for_event',
        'select_daily_question', 'get_all_quiz_categories', 'get_monthly_ranking', 'get_my_ranking_position',
        'get_recent_achievements', 'player_has_life', 'player_is_banned', 'regen_and_get_lives',
        'count_recursos_in_folder', 'cedulario_es_colaborador', 'cedulario_es_creador', 'es_alumno_propio',
        'seguimiento_alumno_valido', 'cedulario_tiene_asignaciones', 'materia_puede_editar',
        'seg_asignacion_alumno', 'get_admin_init_data', 'get_is_prueba_locked', 'apply_referral_code',
        'assign_user_referral_code', 'autocancelar_clases_pendientes', 'answer_daily_question',
        'submit_quiz', 'submit_weekly_case_answer'
      ])
      AND NOT EXISTS (
        SELECT 1 FROM pg_depend d
        WHERE d.refclassid = 'pg_proc'::regclass AND d.refobjid = p.oid AND d.deptype = 'n'
          AND d.classid IN ('pg_rewrite'::regclass, 'pg_attrdef'::regclass, 'pg_constraint'::regclass,
                            'pg_class'::regclass, 'pg_trigger'::regclass)
      )
      AND NOT EXISTS (
        SELECT 1 FROM pg_policy pol
        WHERE coalesce(pg_get_expr(pol.polqual, pol.polrelid), '') LIKE '%' || p.proname || '(%'
           OR coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid), '') LIKE '%' || p.proname || '(%'
      )
      AND NOT EXISTS (
        SELECT 1 FROM pg_proc q
        WHERE q.pronamespace = 'public'::regnamespace
          AND q.oid <> p.oid
          AND q.prokind IN ('f', 'p')
          AND NOT q.prosecdef
          AND q.prolang IN (SELECT oid FROM pg_language WHERE lanname IN ('sql', 'plpgsql'))
          AND pg_get_functiondef(q.oid) LIKE '%' || p.proname || '(%'
      )
  LOOP
    BEGIN
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', r.sig);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.sig);
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE '161: revoke omitido para % (%)', r.sig, SQLERRM;
    END;
  END LOOP;
END $$;

-- (4) Funciones usadas por politicas RLS: quita PUBLIC, conserva anon/authenticated explicitos --
-- (las politicas con rol public se evaluan tambien para anon; si no pudiera ejecutarlas fallaria la consulta)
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
      AND p.proname = ANY (ARRAY[
        'get_user_rol', 'get_current_user_rol', 'is_horario_participant', 'is_own_recurso',
        'alumno_tiene_asignacion_activa', 'game_is_accessible'
      ])
  LOOP
    BEGIN
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', r.sig);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', r.sig);
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE '161: grant omitido para % (%)', r.sig, SQLERRM;
    END;
  END LOOP;
END $$;

-- (5) search_path fijo en funciones de public sin search_path (no pertenecientes a extensiones) --
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.prokind = 'f'
      AND (p.proconfig IS NULL
           OR NOT EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c LIKE 'search_path=%'))
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
  LOOP
    BEGIN
      EXECUTE format('ALTER FUNCTION %s SET search_path = public, extensions, pg_temp', r.sig);
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE '161: search_path omitido para % (%)', r.sig, SQLERRM;
    END;
  END LOOP;
END $$;

-- (6) game_quiz_category_settings: RLS activo sin politicas --------------------------------
-- Solo la tocan funciones SECURITY DEFINER (admin_*_quiz_*, get_quiz_*) y service_role.
DO $$
BEGIN
  IF to_regclass('public.game_quiz_category_settings') IS NOT NULL THEN
    EXECUTE 'COMMENT ON TABLE public.game_quiz_category_settings IS ''Acceso solo via funciones SECURITY DEFINER y service_role; sin acceso directo de clientes (politica deny_all_client_access).''';
    EXECUTE 'DROP POLICY IF EXISTS deny_all_client_access ON public.game_quiz_category_settings';
    EXECUTE 'CREATE POLICY deny_all_client_access ON public.game_quiz_category_settings FOR ALL TO anon, authenticated USING (false) WITH CHECK (false)';
  END IF;
END $$;
