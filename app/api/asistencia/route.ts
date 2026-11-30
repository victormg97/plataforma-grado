import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

export async function GET(request: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  const horarioId = request.nextUrl.searchParams.get('horario_id');

  const { data: callerProfile } = await supabase
    .from('profiles')
    .select('rol')
    .eq('id', user.id)
    .single();

  // Los profesores pueden leer asistencia ajena por RLS (migracion 164); sin horario_id se limita
  // explicitamente a sus propias clases para que el listado no cambie.
  const restrictToOwn = !horarioId && callerProfile?.rol === 'profesor';
  let query = supabase
    .from('asistencia')
    .select(
      restrictToOwn
        ? '*, horario:horarios!inner(*, profesor:profiles!horarios_profesor_id_fkey(cancellation_deadline_hours))'
        : '*, horario:horarios(*, profesor:profiles!horarios_profesor_id_fkey(cancellation_deadline_hours))',
    );
  if (horarioId) {
    query = query.eq('horario_id', horarioId);
  }
  if (restrictToOwn) {
    query = query.eq('horario.profesor_id', user.id);
  }

  const { data, error } = await query.order('created_at', { ascending: false });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json(data);
}

export async function PATCH(request: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  const body = await request.json();
  const { id, estado, nota_alumno } = body;

  const { data, error } = await supabase
    .from('asistencia')
    .update({ estado, nota_alumno })
    .eq('id', id)
    .select()
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json(data);
}
