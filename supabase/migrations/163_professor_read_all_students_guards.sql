-- 163_professor_read_all_students_guards.sql
-- Seguimiento de seguridad (decision de producto): cualquier profesor (y admin) puede LEER los datos de
-- todos los alumnos; editar sigue limitado a sus propios alumnos/clases (eso lo gobiernan las politicas RLS
-- de escritura y las rutas API, que esta migracion no toca). El rol 'lector' y 'alumno' quedan como antes.
--
-- Idempotente (marca guard:fn163) y defensiva: las funciones que el tenant no tenga se omiten sin error;
-- si una existe y no se puede reescribir, la migracion falla completa (no deja estado a medias).
-- Requiere 161 aplicada para get_alumnos_profesor (wrapper plpgsql). Aplicar 160, 161 y 162 antes.
--
-- Cambios de guard (42501 si no se cumple; service_role siempre pasa; firmas sin cambios):
--   get_alumnos_profesor   antes: admin, o profesor con p_profesor_id = su id
--                          ahora: admin o cualquier profesor (p_profesor_id puede ser de otro profesor)
--   get_alumno_dashboard   antes: el propio alumno o admin
--                          ahora: el propio alumno, admin o cualquier profesor
--   get_notas_clase        antes: admin, profesor/alumno de la clase, comision/evaluaciones de simulacion, asistente
--                          ahora: admin, cualquier profesor, alumno de la clase o con asistencia (la comision de una
--                                 simulacion son profesores, ya cubiertos)
--   get_alumno_ficha       antes: SIN guard (cualquier usuario autenticado, incluso alumno o lector, leia la ficha
--                                 de cualquiera y, con p_autor_id, las notas privadas de otro autor)
--                          ahora: admin, cualquier profesor, o el propio alumno; y p_autor_id solo puede ser el propio
--                                 usuario (o admin). La ruta /api/alumnos/[id]/ficha ya envia p_autor_id = user.id.
-- Sin cambios (deliberado): get_profesor_dashboard / get_profesor_prefetch / get_alumno_prefetch (propio o admin).
--
-- Ademas (escritura de horarios, descripcion_clase que se envia por correo):
--   politica 'Profesor gestiona sus horarios': antes cualquier usuario autenticado podia insertar un horario con
--   profesor_id = su propio id (un alumno o lector podia crear clases dirigidas a otro alumno con descripcion arbitraria).
--   ahora exige ademas que el rol del usuario sea profesor o admin.
--
-- Rollback: reemplazar el guard fn163 por el de 161 (get_alumnos_profesor, get_alumno_dashboard, get_notas_clase)
--   y, para get_alumno_ficha, quitar el bloque "guard:fn163". Ver informe-final del seguimiento.
DO $$
DECLARE
  r record;
  v_def text;
  v_guard text;
  v_pos1 int;
  v_pos2 int;
  v_end text := E'  END IF;\n';
BEGIN
  FOR r IN
    SELECT p.oid, p.proname, l.lanname, x.cond
    FROM pg_proc p
    JOIN pg_language l ON l.oid = p.prolang
    JOIN (VALUES
      ('get_alumnos_profesor',
        'auth.uid() IS NOT NULL AND public.get_user_rol()::text IN (''admin'', ''profesor'')'),
      ('get_alumno_dashboard',
        'auth.uid() IS NOT NULL AND (p_alumno_id = auth.uid() OR public.get_user_rol()::text IN (''admin'', ''profesor''))'),
      ('get_notas_clase',
        'auth.uid() IS NOT NULL AND (public.get_user_rol()::text IN (''admin'', ''profesor'') '
        || 'OR EXISTS (SELECT 1 FROM public.horarios h WHERE h.id = p_horario_id AND (h.profesor_id = auth.uid() OR h.alumno_id = auth.uid())) '
        || 'OR EXISTS (SELECT 1 FROM public.asistencia a WHERE a.horario_id = p_horario_id AND a.alumno_id = auth.uid()))'),
      ('get_alumno_ficha',
        'auth.uid() IS NOT NULL AND (public.get_user_rol()::text IN (''admin'', ''profesor'') OR p_alumno_id = auth.uid()) '
        || 'AND (p_autor_id IS NULL OR p_autor_id = auth.uid() OR public.get_user_rol()::text = ''admin'')')
    ) AS x(fname, cond) ON x.fname = p.proname
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.prosecdef
  LOOP
    v_def := pg_get_functiondef(r.oid);
    IF strpos(v_def, 'guard:fn163') > 0 THEN
      CONTINUE; -- ya aplicada
    END IF;
    IF r.lanname <> 'plpgsql' THEN
      RAISE EXCEPTION '163: % no es plpgsql (aplicar 161 primero)', r.proname;
    END IF;
    -- Quita el guard de 161 si existe (desde "-- guard:fn161" hasta su "END IF;").
    v_pos1 := strpos(v_def, '-- guard:fn161');
    IF v_pos1 > 0 THEN
      v_pos2 := strpos(substr(v_def, v_pos1), v_end);
      IF v_pos2 = 0 THEN
        RAISE EXCEPTION '163: no se encontro el fin del guard fn161 en %', r.proname;
      END IF;
      -- v_pos1 - 2 incluye la sangria "  " previa al comentario.
      v_def := substr(v_def, 1, v_pos1 - 3) || substr(v_def, v_pos1 + v_pos2 - 1 + length(v_end));
    END IF;
    v_guard := '  -- guard:fn163' || E'\n'
      || '  IF NOT coalesce(coalesce(auth.role(), '''') = ''service_role'' OR (' || r.cond || '), false) THEN' || E'\n'
      || '    RAISE EXCEPTION ''forbidden'' USING ERRCODE = ''42501'';' || E'\n'
      || '  END IF;' || E'\n';
    IF v_def !~ E'\nBEGIN\\s*\n' THEN
      RAISE EXCEPTION '163: no se encontro BEGIN en %', r.proname;
    END IF;
    v_def := regexp_replace(v_def, E'(\nBEGIN\\s*\n)', E'\\1' || replace(replace(v_guard, E'\\', E'\\\\'), '&', E'\\&'));
    EXECUTE v_def;
  END LOOP;
  -- Verificacion: toda funcion presente debe quedar con guard:fn163 y sin guard:fn161.
  FOR r IN
    SELECT p.proname, pg_get_functiondef(p.oid) AS d
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.prosecdef
      AND p.proname IN ('get_alumnos_profesor', 'get_alumno_dashboard', 'get_notas_clase', 'get_alumno_ficha')
  LOOP
    IF strpos(r.d, 'guard:fn163') = 0 OR strpos(r.d, 'guard:fn161') > 0 THEN
      RAISE EXCEPTION '163: guard no aplicado correctamente a %', r.proname;
    END IF;
  END LOOP;
END $$;

-- Solo profesor/admin pueden crear o editar horarios propios (el admin ya tiene su propia politica ALL).
DO $$
BEGIN
  IF to_regclass('public.horarios') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Profesor gestiona sus horarios" ON public.horarios;
    CREATE POLICY "Profesor gestiona sus horarios" ON public.horarios
      FOR ALL TO public
      USING (profesor_id = (SELECT auth.uid()) AND (SELECT public.get_user_rol()::text) IN ('profesor', 'admin'));
  END IF;
END $$;
