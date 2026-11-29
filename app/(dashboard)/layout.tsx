import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getSessionProfile } from '@/lib/auth/session';
import { prefetchDashboardData } from '@/lib/prefetch/dashboard';
import { DashboardLayoutClient } from './DashboardLayoutClient';

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getSessionProfile();
  if (!session) redirect('/login');
  const { userId, profile } = session;

  // Solo los alumnos necesitan la consulta de graduacion
  let pasoPrueba = false;
  if (profile.rol === 'alumno') {
    const supabase = await createClient();
    const { data: extra } = await supabase
      .from('alumnos_extra')
      .select('paso_prueba')
      .eq('alumno_id', userId)
      .single();
    pasoPrueba = extra?.paso_prueba === true;
  }
  // Block access if account is inactive
  if (!profile.activo) redirect('/login?blocked=1');

  // For alumnos, check graduation status (used for easter-egg theme)
  const esGraduado = pasoPrueba;

  // Prefetch role-specific data server-side so the first page renders
  // with data already in the React Query cache (zero loading spinners).
  const dehydratedState = await prefetchDashboardData(userId, profile.rol);

  return (
    <DashboardLayoutClient profile={profile} esGraduado={esGraduado} dehydratedState={dehydratedState}>
      {children}
    </DashboardLayoutClient>
  );
}
