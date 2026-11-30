# Pruebas SQL

## rls_role_matrix.sql

Matriz de roles (admin, profesor dueno, profesor de comision de simulacion, profesor de otra simulacion,
profesor ajeno, alumno, alumno ajeno, lector) contra RLS y RPC de `horarios`, `notas_clase`, `asistencia`,
`pruebas`, `pagos` y las RPC `get_alumno_ficha`, `get_notas_clase`, `get_alumnos_profesor`, `get_alumno_dashboard`.

- Crea sus propios usuarios y datos dentro de la transaccion; nada persiste.
- El archivo no contiene `BEGIN` ni `ROLLBACK`: envuelvelo siempre.
- Falla con `RAISE EXCEPTION '[matriz] <caso>: esperado X, obtenido Y'` en el primer caso incorrecto.
- Requiere 160 a 163 aplicadas. Los casos de simulacion y lectura entre profesores requieren la 164.

```sql
-- Con la 164 aun sin aplicar (verificacion previa):
BEGIN;
-- pegar supabase/migrations/164_simulacion_profesor_write_and_professor_read.sql
-- pegar supabase/tests/rls_role_matrix.sql
ROLLBACK;

-- Con la 164 aplicada (regresion):
BEGIN;
-- pegar supabase/tests/rls_role_matrix.sql
ROLLBACK;
```

Si el perfil de algun usuario fixture no queda con el rol esperado, la matriz falla con un mensaje de fixture
(revisar `handle_new_user` del tenant).

Secciones: `SET LOCAL rlsm.only = 'write'` (o `notas`, `select`, `rpc`) antes de la matriz ejecuta solo esa seccion (util para dividir en llamadas pequenas). Sin la variable corre todo.
