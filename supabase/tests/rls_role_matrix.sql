-- rls_role_matrix.sql
-- Matriz repetible de roles para horarios / notas_clase / asistencia / pruebas / pagos y las RPC de alumno.
-- Se ejecuta dentro de BEGIN ... ROLLBACK (no deja datos). Ver supabase/tests/README.md.
-- Lanza RAISE EXCEPTION '[matriz] <caso>: esperado X, obtenido Y' en el primer caso que falle.
--
-- Uso tipico (la migracion 164 va ANTES de la matriz si aun no esta aplicada en el tenant):
--   BEGIN;  <contenido de la migracion 164>;  <este archivo>;  ROLLBACK;
-- Si la 164 ya esta aplicada: BEGIN; <este archivo>; ROLLBACK;
-- Este archivo NO incluye BEGIN ni ROLLBACK a proposito, para poder concatenarlo.

-- Ayudante: ejecuta p_sql como p_uid (rol authenticated + claims) y compara con p_expected.
--   p_expected: 'rows:N' (filas afectadas/devueltas) o 'err:SQLSTATE'.
CREATE OR REPLACE FUNCTION public._rlsm_check(p_label text, p_uid uuid, p_sql text, p_expected text)
RETURNS void
LANGUAGE plpgsql
AS $fn$
DECLARE
  v_rows int;
  v_got text;
BEGIN
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN
    EXECUTE p_sql;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    v_got := 'rows:' || v_rows;
  EXCEPTION WHEN OTHERS THEN
    v_got := 'err:' || SQLSTATE;
  END;
  EXECUTE 'RESET ROLE';
  IF v_got IS DISTINCT FROM p_expected THEN
    RAISE EXCEPTION '[matriz] %: esperado %, obtenido %', p_label, p_expected, v_got;
  END IF;
END;
$fn$;

DO $matrix$
DECLARE
  u_admin   uuid := 'a0000000-0000-4000-8000-000000000001';
  u_owner   uuid := 'a0000000-0000-4000-8000-000000000002';
  u_comis   uuid := 'a0000000-0000-4000-8000-000000000003';
  u_comis2  uuid := 'a0000000-0000-4000-8000-000000000004';
  u_ajeno   uuid := 'a0000000-0000-4000-8000-000000000005';
  u_alumno  uuid := 'a0000000-0000-4000-8000-000000000006';
  u_alumno2 uuid := 'a0000000-0000-4000-8000-000000000007';
  u_lector  uuid := 'a0000000-0000-4000-8000-000000000008';
  h_norm    uuid := 'b0000000-0000-4000-8000-000000000001';
  h_sim1    uuid := 'b0000000-0000-4000-8000-000000000002';
  h_sim2    uuid := 'b0000000-0000-4000-8000-000000000003';
  n_1       uuid := 'c0000000-0000-4000-8000-000000000001';
  r record;
  v_only text := coalesce(nullif(current_setting('rlsm.only', true), ''), 'all');
BEGIN
  -- Fixtures (como rol de sesion, sin RLS) -----------------------------------------------------
  FOR r IN SELECT * FROM (VALUES
      (u_admin,   'admin'),   (u_owner, 'profesor'), (u_comis, 'profesor'), (u_comis2, 'profesor'),
      (u_ajeno,   'profesor'), (u_alumno, 'alumno'), (u_alumno2, 'alumno'), (u_lector, 'lector')
    ) AS x(id, rol)
  LOOP
    INSERT INTO auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    VALUES (r.id, 'authenticated', 'authenticated', 'rlsm+' || r.id || '@example.invalid',
            jsonb_build_object('rol', r.rol), jsonb_build_object('rol', r.rol, 'nombre', 'Matriz', 'apellido', r.rol),
            now(), now());
    -- Si el tenant no crea el perfil con el rol esperado, se ajusta y se verifica.
    INSERT INTO public.profiles (id, email, nombre, apellido, rol)
    VALUES (r.id, 'rlsm+' || r.id || '@example.invalid', 'Matriz', r.rol, r.rol::public.user_rol)
    ON CONFLICT (id) DO NOTHING;
    IF (SELECT p.rol::text FROM public.profiles p WHERE p.id = r.id) IS DISTINCT FROM r.rol THEN
      RAISE EXCEPTION '[matriz] fixture: el perfil % no quedo con rol % (revisar handle_new_user de este tenant)', r.id, r.rol;
    END IF;
  END LOOP;

  INSERT INTO public.horarios (id, profesor_id, alumno_id, titulo, descripcion, fecha, hora_inicio, hora_fin, tipo_clase) VALUES
    (h_norm, u_owner, u_alumno,  'Clase normal',  'original', '2099-01-10', '10:00', '11:00', 'normal'),
    (h_sim1, u_owner, u_alumno,  'Simulacion 1',  'original', '2099-01-11', '10:00', '11:00', 'simulacion'),
    (h_sim2, u_owner, u_alumno2, 'Simulacion 2',  'original', '2099-01-12', '10:00', '11:00', 'simulacion');
  INSERT INTO public.simulacion_comision (horario_id, profesor_id) VALUES (h_sim1, u_comis), (h_sim2, u_comis2);
  INSERT INTO public.asistencia (horario_id, alumno_id) VALUES (h_norm, u_alumno)
    ON CONFLICT DO NOTHING;
  INSERT INTO public.notas_clase (id, horario_id, autor_id, contenido) VALUES (n_1, h_norm, u_owner, 'nota fixture');
  INSERT INTO public.pruebas (alumno_id, profesor_id, horario_id, nombre, fecha) VALUES (u_alumno, u_owner, h_norm, 'Prueba fixture', '2099-01-10');
  INSERT INTO public.pagos (alumno_id, anio, mes) VALUES (u_alumno, 2099, 1);

  IF v_only IN ('all', 'write') THEN
  -- 1) UPDATE horarios.descripcion ---------------------------------------------------------------
  PERFORM public._rlsm_check('update descripcion: dueno',  u_owner,  format('UPDATE public.horarios SET descripcion = %L WHERE id = %L', 'x', h_sim1), 'rows:1');
  PERFORM public._rlsm_check('update descripcion: admin',  u_admin,  format('UPDATE public.horarios SET descripcion = %L WHERE id = %L', 'x', h_sim1), 'rows:1');
  PERFORM public._rlsm_check('update descripcion: comision de la simulacion', u_comis, format('UPDATE public.horarios SET descripcion = %L WHERE id = %L', 'x', h_sim1), 'rows:1');
  PERFORM public._rlsm_check('update descripcion: comision de OTRA simulacion', u_comis2, format('UPDATE public.horarios SET descripcion = %L WHERE id = %L', 'x', h_sim1), 'rows:0');
  PERFORM public._rlsm_check('update descripcion: comision en clase normal', u_comis, format('UPDATE public.horarios SET descripcion = %L WHERE id = %L', 'x', h_norm), 'rows:0');
  PERFORM public._rlsm_check('update descripcion: profesor ajeno', u_ajeno, format('UPDATE public.horarios SET descripcion = %L WHERE id = %L', 'x', h_sim1), 'rows:0');
  PERFORM public._rlsm_check('update descripcion: alumno', u_alumno, format('UPDATE public.horarios SET descripcion = %L WHERE id = %L', 'x', h_sim1), 'rows:0');
  PERFORM public._rlsm_check('update descripcion: lector', u_lector, format('UPDATE public.horarios SET descripcion = %L WHERE id = %L', 'x', h_sim1), 'rows:0');

  -- 2) La comision no cambia columnas protegidas ---------------------------------------------------
  PERFORM public._rlsm_check('comision cambia profesor_id', u_comis, format('UPDATE public.horarios SET profesor_id = %L WHERE id = %L', u_ajeno, h_sim1), 'err:42501');
  PERFORM public._rlsm_check('comision cambia alumno_id',   u_comis, format('UPDATE public.horarios SET alumno_id = %L WHERE id = %L', u_alumno2, h_sim1), 'err:42501');
  PERFORM public._rlsm_check('comision cambia activo',      u_comis, format('UPDATE public.horarios SET activo = false WHERE id = %L', h_sim1), 'err:42501');
  PERFORM public._rlsm_check('comision cambia tipo_clase',  u_comis, format('UPDATE public.horarios SET tipo_clase = %L WHERE id = %L', 'normal', h_sim1), 'err:42501');
  PERFORM public._rlsm_check('comision cambia es_recurrente', u_comis, format('UPDATE public.horarios SET es_recurrente = true WHERE id = %L', h_sim1), 'err:42501');

  -- 2b) Lista blanca de columnas para la comision (titulo, descripcion, fecha, hora_inicio, hora_fin, enlace_conexion)
  PERFORM public._rlsm_check('comision cambia titulo (permitido)', u_comis, format('UPDATE public.horarios SET titulo = %L WHERE id = %L', 'T2', h_sim1), 'rows:1');
  PERFORM public._rlsm_check('comision cambia fecha (permitido)', u_comis, format('UPDATE public.horarios SET fecha = %L WHERE id = %L', '2099-01-13', h_sim1), 'rows:1');
  PERFORM public._rlsm_check('comision cambia hora_inicio/hora_fin (permitido)', u_comis, format('UPDATE public.horarios SET hora_inicio = %L, hora_fin = %L WHERE id = %L', '12:00', '13:00', h_sim1), 'rows:1');
  PERFORM public._rlsm_check('comision cambia enlace_conexion (permitido)', u_comis, format('UPDATE public.horarios SET enlace_conexion = %L WHERE id = %L', 'https://example.invalid/m', h_sim1), 'rows:1');
  PERFORM public._rlsm_check('comision cambia from_programa (no permitido)', u_comis, format('UPDATE public.horarios SET from_programa = true WHERE id = %L', h_sim1), 'err:42501');
  PERFORM public._rlsm_check('comision mezcla permitido + from_programa', u_comis, format('UPDATE public.horarios SET descripcion = %L, from_programa = true WHERE id = %L', 'x', h_sim1), 'err:42501');
  PERFORM public._rlsm_check('dueno cambia from_programa', u_owner, format('UPDATE public.horarios SET from_programa = true WHERE id = %L', h_sim1), 'rows:1');
  PERFORM public._rlsm_check('admin cambia es_recurrente', u_admin, format('UPDATE public.horarios SET es_recurrente = true WHERE id = %L', h_sim1), 'rows:1');
  PERFORM public._rlsm_check('alumno cambia from_programa', u_alumno, format('UPDATE public.horarios SET from_programa = true WHERE id = %L', h_sim1), 'rows:0');
  PERFORM public._rlsm_check('lector cambia titulo', u_lector, format('UPDATE public.horarios SET titulo = %L WHERE id = %L', 'x', h_sim1), 'rows:0');
  PERFORM public._rlsm_check('profesor ajeno cambia titulo', u_ajeno, format('UPDATE public.horarios SET titulo = %L WHERE id = %L', 'x', h_sim1), 'rows:0');
  PERFORM public._rlsm_check('profesor ajeno cambia activo', u_ajeno, format('UPDATE public.horarios SET activo = false WHERE id = %L', h_sim1), 'rows:0');
  END IF;
  IF v_only IN ('all', 'notas') THEN
  -- 3) INSERT notas_clase ---------------------------------------------------------------------------------
  PERFORM public._rlsm_check('nota: dueno',  u_owner, format('INSERT INTO public.notas_clase (horario_id, autor_id, contenido) VALUES (%L, %L, %L)', h_sim1, u_owner, 'n'), 'rows:1');
  PERFORM public._rlsm_check('nota: admin',  u_admin, format('INSERT INTO public.notas_clase (horario_id, autor_id, contenido) VALUES (%L, %L, %L)', h_sim1, u_admin, 'n'), 'rows:1');
  PERFORM public._rlsm_check('nota: comision de ESA simulacion', u_comis, format('INSERT INTO public.notas_clase (horario_id, autor_id, contenido) VALUES (%L, %L, %L)', h_sim1, u_comis, 'n'), 'rows:1');
  PERFORM public._rlsm_check('nota: comision suplantando autor', u_comis, format('INSERT INTO public.notas_clase (horario_id, autor_id, contenido) VALUES (%L, %L, %L)', h_sim1, u_owner, 'n'), 'err:42501');
  PERFORM public._rlsm_check('nota: comision de OTRA simulacion', u_comis2, format('INSERT INTO public.notas_clase (horario_id, autor_id, contenido) VALUES (%L, %L, %L)', h_sim1, u_comis2, 'n'), 'err:42501');
  PERFORM public._rlsm_check('nota: comision en clase normal', u_comis, format('INSERT INTO public.notas_clase (horario_id, autor_id, contenido) VALUES (%L, %L, %L)', h_norm, u_comis, 'n'), 'err:42501');
  PERFORM public._rlsm_check('nota: profesor ajeno', u_ajeno, format('INSERT INTO public.notas_clase (horario_id, autor_id, contenido) VALUES (%L, %L, %L)', h_sim1, u_ajeno, 'n'), 'err:42501');
  PERFORM public._rlsm_check('nota: lector', u_lector, format('INSERT INTO public.notas_clase (horario_id, autor_id, contenido) VALUES (%L, %L, %L)', h_sim1, u_lector, 'n'), 'err:42501');
  PERFORM public._rlsm_check('nota: alumno en su clase', u_alumno, format('INSERT INTO public.notas_clase (horario_id, autor_id, contenido) VALUES (%L, %L, %L)', h_norm, u_alumno, 'n'), 'rows:1');
  PERFORM public._rlsm_check('nota: alumno en clase ajena', u_alumno2, format('INSERT INTO public.notas_clase (horario_id, autor_id, contenido) VALUES (%L, %L, %L)', h_norm, u_alumno2, 'n'), 'err:42501');

  END IF;
  IF v_only IN ('all', 'select') THEN
  -- 4) SELECT directo -------------------------------------------------------------------------------------
  PERFORM public._rlsm_check('select horarios: profesor ajeno', u_ajeno, format('SELECT * FROM public.horarios WHERE id = %L', h_norm), 'rows:1');
  PERFORM public._rlsm_check('select notas_clase: profesor ajeno', u_ajeno, format('SELECT * FROM public.notas_clase WHERE id = %L', n_1), 'rows:1');
  PERFORM public._rlsm_check('select asistencia: profesor ajeno', u_ajeno, format('SELECT * FROM public.asistencia WHERE horario_id = %L', h_norm), 'rows:1');
  PERFORM public._rlsm_check('select pruebas: profesor ajeno', u_ajeno, format('SELECT * FROM public.pruebas WHERE horario_id = %L', h_norm), 'rows:1');
  PERFORM public._rlsm_check('select pagos: profesor ajeno (cerrado)', u_ajeno, format('SELECT * FROM public.pagos WHERE alumno_id = %L', u_alumno), 'rows:0');
  PERFORM public._rlsm_check('select pagos: profesor dueno (cerrado)', u_owner, format('SELECT * FROM public.pagos WHERE alumno_id = %L', u_alumno), 'rows:0');
  PERFORM public._rlsm_check('select horarios: lector', u_lector, format('SELECT * FROM public.horarios WHERE id = %L', h_norm), 'rows:0');
  PERFORM public._rlsm_check('select notas_clase: lector', u_lector, format('SELECT * FROM public.notas_clase WHERE id = %L', n_1), 'rows:0');
  PERFORM public._rlsm_check('select asistencia: lector', u_lector, format('SELECT * FROM public.asistencia WHERE horario_id = %L', h_norm), 'rows:0');
  PERFORM public._rlsm_check('select pruebas: lector', u_lector, format('SELECT * FROM public.pruebas WHERE horario_id = %L', h_norm), 'rows:0');
  PERFORM public._rlsm_check('select horarios: alumno ajeno', u_alumno2, format('SELECT * FROM public.horarios WHERE id = %L', h_norm), 'rows:0');
  PERFORM public._rlsm_check('select notas_clase: alumno ajeno', u_alumno2, format('SELECT * FROM public.notas_clase WHERE id = %L', n_1), 'rows:0');
  PERFORM public._rlsm_check('select asistencia: alumno ajeno', u_alumno2, format('SELECT * FROM public.asistencia WHERE horario_id = %L', h_norm), 'rows:0');
  PERFORM public._rlsm_check('select pruebas: alumno ajeno', u_alumno2, format('SELECT * FROM public.pruebas WHERE horario_id = %L', h_norm), 'rows:0');
  PERFORM public._rlsm_check('select pagos: alumno ajeno', u_alumno2, format('SELECT * FROM public.pagos WHERE alumno_id = %L', u_alumno), 'rows:0');

  -- 5) El profesor ajeno solo LEE (sin escritura) ------------------------------------------------------------
  PERFORM public._rlsm_check('profesor ajeno no edita horario normal', u_ajeno, format('UPDATE public.horarios SET descripcion = %L WHERE id = %L', 'x', h_norm), 'rows:0');
  PERFORM public._rlsm_check('profesor ajeno no edita nota ajena', u_ajeno, format('UPDATE public.notas_clase SET contenido = %L WHERE id = %L', 'x', n_1), 'rows:0');
  PERFORM public._rlsm_check('profesor ajeno no borra asistencia', u_ajeno, format('DELETE FROM public.asistencia WHERE horario_id = %L', h_norm), 'rows:0');
  PERFORM public._rlsm_check('profesor ajeno no edita pruebas de otro', u_ajeno, format('UPDATE public.pruebas SET observaciones = %L WHERE horario_id = %L', 'x', h_norm), 'rows:0');

  END IF;
  IF v_only IN ('all', 'rpc') THEN
  -- 6) RPC ------------------------------------------------------------------------------------------------------
  PERFORM public._rlsm_check('rpc get_alumno_ficha: profesor ajeno', u_ajeno, format('SELECT public.get_alumno_ficha(p_alumno_id := %L)', u_alumno), 'rows:1');
  PERFORM public._rlsm_check('rpc get_alumno_ficha: alumno ajeno', u_alumno2, format('SELECT public.get_alumno_ficha(p_alumno_id := %L)', u_alumno), 'err:42501');
  PERFORM public._rlsm_check('rpc get_alumno_ficha: lector', u_lector, format('SELECT public.get_alumno_ficha(p_alumno_id := %L)', u_alumno), 'err:42501');
  PERFORM public._rlsm_check('rpc get_notas_clase: profesor ajeno', u_ajeno, format('SELECT public.get_notas_clase(%L)', h_norm), 'rows:1');
  PERFORM public._rlsm_check('rpc get_notas_clase: alumno ajeno', u_alumno2, format('SELECT public.get_notas_clase(%L)', h_norm), 'err:42501');
  PERFORM public._rlsm_check('rpc get_notas_clase: lector', u_lector, format('SELECT public.get_notas_clase(%L)', h_norm), 'err:42501');
  -- Set-returning y sin alumnos asignados en el fixture: lo que se verifica es que NO lanza 42501.
  PERFORM public._rlsm_check('rpc get_alumnos_profesor: profesor ajeno', u_ajeno, format('SELECT public.get_alumnos_profesor(p_profesor_id := %L)', u_owner), 'rows:0');
  PERFORM public._rlsm_check('rpc get_alumnos_profesor: alumno', u_alumno2, format('SELECT public.get_alumnos_profesor(p_profesor_id := %L)', u_owner), 'err:42501');
  PERFORM public._rlsm_check('rpc get_alumnos_profesor: lector', u_lector, format('SELECT public.get_alumnos_profesor(p_profesor_id := %L)', u_owner), 'err:42501');
  PERFORM public._rlsm_check('rpc get_alumno_dashboard: profesor ajeno', u_ajeno, format('SELECT public.get_alumno_dashboard(%L)', u_alumno), 'rows:1');
  PERFORM public._rlsm_check('rpc get_alumno_dashboard: alumno ajeno', u_alumno2, format('SELECT public.get_alumno_dashboard(%L)', u_alumno), 'err:42501');
  PERFORM public._rlsm_check('rpc get_alumno_dashboard: lector', u_lector, format('SELECT public.get_alumno_dashboard(%L)', u_alumno), 'err:42501');

  -- 7) INSERT horarios por alumno/lector con profesor_id propio --------------------------------------------------
  PERFORM public._rlsm_check('insert horario: alumno con profesor_id propio', u_alumno,
    format('INSERT INTO public.horarios (profesor_id, alumno_id, titulo, fecha, hora_inicio, hora_fin) VALUES (%L, %L, %L, %L, %L, %L)', u_alumno, u_alumno2, 't', '2099-02-01', '10:00', '11:00'), 'err:42501');
  PERFORM public._rlsm_check('insert horario: lector con profesor_id propio', u_lector,
    format('INSERT INTO public.horarios (profesor_id, alumno_id, titulo, fecha, hora_inicio, hora_fin) VALUES (%L, %L, %L, %L, %L, %L)', u_lector, u_alumno2, 't', '2099-02-02', '10:00', '11:00'), 'err:42501');

  END IF;
  RAISE NOTICE '[matriz] seccion % ok', v_only;
  RAISE NOTICE '[matriz] todos los casos pasaron';
END
$matrix$;

DROP FUNCTION IF EXISTS public._rlsm_check(text, uuid, text, text);
