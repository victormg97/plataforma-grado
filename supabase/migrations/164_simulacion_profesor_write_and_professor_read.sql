-- 164_simulacion_profesor_write_and_professor_read.sql
-- Seguimiento de seguridad. Idempotente y defensiva (se puede ejecutar varias veces; omite con NOTICE lo opcional).
-- Aplicar despues de 160, 161, 162 y 163.
--
-- (0) Precondiciones DURAS (falla con EXCEPTION si faltan): tabla public.horarios, funcion public.get_user_rol() y
--     los guards de la 163 (marca guard:fn163) en las funciones de lectura que el tenant tenga.
--     Opcionales (se omiten con NOTICE): tablas simulacion_comision / simulacion_evaluaciones, notas_clase,
--     asistencia, pruebas, columna horarios.es_recurrente.
-- (a) public.is_simulacion_profesor(p_horario_id): el usuario autenticado es profesor/admin y pertenece a la
--     comision (simulacion_comision) o a las evaluaciones (simulacion_evaluaciones) de un horario tipo_clase='simulacion'.
--     plpgsql: si una tabla simulacion_* no existe, esa rama devuelve false (sin error).
-- (b) horarios: el profesor de la simulacion puede editar la clase (ademas del dueno y el admin).
-- (c) trigger (lista blanca): quien edita solo por ser de la simulacion (no dueno, no admin) solo puede cambiar
--     titulo, descripcion, fecha, hora_inicio, hora_fin y enlace_conexion (los campos que permite
--     PATCH /api/horarios/[id] a la comision); updated_at se ignora. Cualquier otra columna -> 42501.
--     Dueno, admin y service_role conservan todos los derechos. Alumno y lector no tienen politica de escritura.
-- (d) notas_clase: el profesor de ESA simulacion puede crear notas (autor_id = el mismo).
-- (e) Lectura directa (solo SELECT) para el rol profesor en horarios, notas_clase, asistencia y pruebas.
--     NO se abre pagos ni notas_alumno. La escritura sigue limitada a las politicas existentes.
--
-- Rollback: DROP POLICY de las 6 politicas nombradas abajo, DROP TRIGGER trg_horarios_simulacion_guard,
--   DROP FUNCTION public.horarios_simulacion_guard(), DROP FUNCTION public.is_simulacion_profesor(uuid).
-- (0) Precondiciones ------------------------------------------------------------------------------
DO $$
DECLARE
  v_fn text;
  v_src text;
BEGIN
  IF to_regclass('public.horarios') IS NULL THEN
    RAISE EXCEPTION '164: precondicion: falta la tabla public.horarios';
  END IF;
  IF to_regprocedure('public.get_user_rol()') IS NULL THEN
    RAISE EXCEPTION '164: precondicion: falta public.get_user_rol() (aplicar 160 a 163 antes)';
  END IF;
  FOREACH v_fn IN ARRAY ARRAY['get_alumnos_profesor', 'get_alumno_dashboard', 'get_notas_clase', 'get_alumno_ficha']
  LOOP
    FOR v_src IN
      SELECT p.prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = v_fn
    LOOP
      IF strpos(v_src, 'guard:fn163') = 0 THEN
        RAISE EXCEPTION '164: precondicion: % no tiene el guard de la 163 (aplicar 163 antes)', v_fn;
      END IF;
    END LOOP;
  END LOOP;
  IF to_regclass('public.simulacion_comision') IS NULL THEN
    RAISE NOTICE '164: falta simulacion_comision; se omiten las politicas de simulacion';
  END IF;
  IF to_regclass('public.simulacion_evaluaciones') IS NULL THEN
    RAISE NOTICE '164: falta simulacion_evaluaciones; solo cuenta la comision';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'horarios' AND column_name = 'es_recurrente') THEN
    RAISE NOTICE '164: horarios.es_recurrente no existe; la lista blanca del trigger no la necesita';
  END IF;
END $$;
-- (a) Funcion de pertenencia -------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_simulacion_profesor(p_horario_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_ok boolean := false;
BEGIN
  IF v_uid IS NULL OR p_horario_id IS NULL THEN
    RETURN false;
  END IF;
  IF coalesce(public.get_user_rol()::text, '') NOT IN ('profesor', 'admin') THEN
    RETURN false;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.horarios h
                 WHERE h.id = p_horario_id AND h.tipo_clase::text = 'simulacion') THEN
    RETURN false;
  END IF;
  IF to_regclass('public.simulacion_comision') IS NOT NULL THEN
    SELECT EXISTS (SELECT 1 FROM public.simulacion_comision sc
                   WHERE sc.horario_id = p_horario_id AND sc.profesor_id = v_uid) INTO v_ok;
    IF v_ok THEN RETURN true; END IF;
  END IF;
  IF to_regclass('public.simulacion_evaluaciones') IS NOT NULL THEN
    SELECT EXISTS (SELECT 1 FROM public.simulacion_evaluaciones se
                   WHERE se.horario_id = p_horario_id AND se.profesor_id = v_uid) INTO v_ok;
    IF v_ok THEN RETURN true; END IF;
  END IF;
  RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION public.is_simulacion_profesor(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_simulacion_profesor(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.is_simulacion_profesor(uuid) TO authenticated, service_role;
-- (c) Trigger con lista blanca de columnas para la comision ---------------------------------------
CREATE OR REPLACE FUNCTION public.horarios_simulacion_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_allowed text[] := ARRAY['titulo', 'descripcion', 'fecha', 'hora_inicio', 'hora_fin', 'enlace_conexion', 'updated_at'];
BEGIN
  IF auth.uid() IS NOT NULL
     AND OLD.profesor_id IS DISTINCT FROM auth.uid()
     AND coalesce(public.get_user_rol()::text, '') <> 'admin'
     AND public.is_simulacion_profesor(OLD.id)
     AND (to_jsonb(NEW) - v_allowed) IS DISTINCT FROM (to_jsonb(OLD) - v_allowed)
  THEN
    RAISE EXCEPTION 'forbidden: columna protegida' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
DO $$
BEGIN
  IF to_regclass('public.horarios') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_horarios_simulacion_guard ON public.horarios;
    CREATE TRIGGER trg_horarios_simulacion_guard
      BEFORE UPDATE ON public.horarios
      FOR EACH ROW EXECUTE FUNCTION public.horarios_simulacion_guard();
  END IF;
END $$;
-- (b), (d), (e) Politicas --------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.horarios') IS NOT NULL
     AND to_regclass('public.simulacion_comision') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Profesor de simulacion edita su simulacion" ON public.horarios;
    CREATE POLICY "Profesor de simulacion edita su simulacion" ON public.horarios
      FOR UPDATE TO authenticated
      USING (public.is_simulacion_profesor(id))
      WITH CHECK (public.is_simulacion_profesor(id) AND tipo_clase::text = 'simulacion');
  END IF;

  IF to_regclass('public.notas_clase') IS NOT NULL
     AND to_regclass('public.simulacion_comision') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Profesor de simulacion crea notas" ON public.notas_clase;
    CREATE POLICY "Profesor de simulacion crea notas" ON public.notas_clase
      FOR INSERT TO authenticated
      WITH CHECK (autor_id = (SELECT auth.uid()) AND public.is_simulacion_profesor(horario_id));
  END IF;

  IF to_regclass('public.horarios') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Profesor lee todos los horarios" ON public.horarios;
    CREATE POLICY "Profesor lee todos los horarios" ON public.horarios
      FOR SELECT TO authenticated
      USING ((SELECT public.get_user_rol()::text) = 'profesor');
  END IF;

  IF to_regclass('public.notas_clase') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Profesor lee todas las notas de clase" ON public.notas_clase;
    CREATE POLICY "Profesor lee todas las notas de clase" ON public.notas_clase
      FOR SELECT TO authenticated
      USING ((SELECT public.get_user_rol()::text) = 'profesor');
  END IF;

  IF to_regclass('public.asistencia') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Profesor lee toda la asistencia" ON public.asistencia;
    CREATE POLICY "Profesor lee toda la asistencia" ON public.asistencia
      FOR SELECT TO authenticated
      USING ((SELECT public.get_user_rol()::text) = 'profesor');
  END IF;

  IF to_regclass('public.pruebas') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Profesor lee todas las pruebas" ON public.pruebas;
    CREATE POLICY "Profesor lee todas las pruebas" ON public.pruebas
      FOR SELECT TO authenticated
      USING ((SELECT public.get_user_rol()::text) = 'profesor');
  END IF;
END $$;

-- (f) Verificacion final --------------------------------------------------------------------------
DO $$
DECLARE
  v_missing text := '';
  r record;
BEGIN
  IF to_regprocedure('public.is_simulacion_profesor(uuid)') IS NULL THEN
    v_missing := v_missing || ' is_simulacion_profesor';
  END IF;
  IF to_regprocedure('public.horarios_simulacion_guard()') IS NULL THEN
    v_missing := v_missing || ' horarios_simulacion_guard';
  END IF;
  IF to_regclass('public.horarios') IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.horarios'::regclass
      AND tgname = 'trg_horarios_simulacion_guard' AND NOT tgisinternal) THEN
    v_missing := v_missing || ' trigger';
  END IF;
  FOR r IN
    SELECT * FROM (VALUES
      ('horarios', 'Profesor de simulacion edita su simulacion'),
      ('notas_clase', 'Profesor de simulacion crea notas'),
      ('horarios', 'Profesor lee todos los horarios'),
      ('notas_clase', 'Profesor lee todas las notas de clase'),
      ('asistencia', 'Profesor lee toda la asistencia'),
      ('pruebas', 'Profesor lee todas las pruebas')
    ) AS x(t, p)
  LOOP
    IF to_regclass('public.' || r.t) IS NOT NULL
       AND to_regclass('public.simulacion_comision') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM pg_policies
                       WHERE schemaname = 'public' AND tablename = r.t AND policyname = r.p) THEN
      v_missing := v_missing || ' policy:' || r.t || '/' || r.p;
    END IF;
  END LOOP;
  IF v_missing <> '' THEN
    RAISE EXCEPTION '164: faltan piezas:%', v_missing;
  END IF;
END $$;
