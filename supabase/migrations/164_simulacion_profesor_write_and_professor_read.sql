-- 164_simulacion_profesor_write_and_professor_read.sql
-- Seguimiento de seguridad. Idempotente y defensiva (se puede ejecutar varias veces; omite tablas ausentes).
-- Aplicar despues de 160, 161, 162 y 163.
--
-- (a) public.is_simulacion_profesor(p_horario_id): el usuario autenticado es profesor/admin y pertenece a la
--     comision (simulacion_comision) o a las evaluaciones (simulacion_evaluaciones) de un horario tipo_clase='simulacion'.
-- (b) horarios: el profesor de la simulacion puede editar la clase (ademas del dueno y el admin).
-- (c) trigger: quien edita solo por ser de la simulacion (no dueno, no admin) no puede cambiar
--     profesor_id, alumno_id, tipo_clase, activo ni es_recurrente.
-- (d) notas_clase: el profesor de ESA simulacion puede crear notas (autor_id = el mismo).
-- (e) Lectura directa (solo SELECT) para el rol profesor en horarios, notas_clase, asistencia y pruebas.
--     NO se abre pagos ni notas_alumno. La escritura sigue limitada a las politicas existentes.
--
-- Rollback: DROP POLICY de las 6 politicas nombradas abajo, DROP TRIGGER trg_horarios_simulacion_guard,
--   DROP FUNCTION public.horarios_simulacion_guard(), DROP FUNCTION public.is_simulacion_profesor(uuid).

-- (a) Funcion de pertenencia -------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_simulacion_profesor(p_horario_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce(
    auth.uid() IS NOT NULL
    AND public.get_user_rol()::text IN ('profesor', 'admin')
    AND EXISTS (
      SELECT 1 FROM public.horarios h
      WHERE h.id = p_horario_id
        AND h.tipo_clase::text = 'simulacion'
        AND (
          EXISTS (SELECT 1 FROM public.simulacion_comision sc
                  WHERE sc.horario_id = h.id AND sc.profesor_id = auth.uid())
          OR EXISTS (SELECT 1 FROM public.simulacion_evaluaciones se
                     WHERE se.horario_id = h.id AND se.profesor_id = auth.uid())
        )
    ),
    false
  );
$$;

REVOKE ALL ON FUNCTION public.is_simulacion_profesor(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_simulacion_profesor(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.is_simulacion_profesor(uuid) TO authenticated, service_role;

-- (c) Trigger de columnas protegidas -------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.horarios_simulacion_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NOT NULL
     AND OLD.profesor_id IS DISTINCT FROM auth.uid()
     AND public.get_user_rol()::text <> 'admin'
     AND public.is_simulacion_profesor(OLD.id)
     AND (
       NEW.profesor_id   IS DISTINCT FROM OLD.profesor_id
       OR NEW.alumno_id     IS DISTINCT FROM OLD.alumno_id
       OR NEW.tipo_clase    IS DISTINCT FROM OLD.tipo_clase
       OR NEW.activo        IS DISTINCT FROM OLD.activo
       OR NEW.es_recurrente IS DISTINCT FROM OLD.es_recurrente
     ) THEN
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
