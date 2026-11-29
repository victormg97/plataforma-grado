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

  // Block access if account is inactive (antes de lanzar cualquier prefetch)
  if (!profile.activo) redirect('/login?blocked=1');

  // Prefetch role-specific data server-side so the first page renders
  // with data already in the React Query cache (zero loading spinners).
  // Se mantiene el modelo de prefetch completo: el Sidebar/Navbar leen esas queryKeys
  // en el primer render, asi que no se transmite el shell antes del prefetch.
  // Para alumnos, la consulta de graduacion (tema "easter-egg") corre en paralelo con el prefetch.
  const prefetchPromise = prefetchDashboardData(userId, profile.rol);
  const pasoPruebaPromise =
    profile.rol === 'alumno'
      ? createClient()
          .then((supabase) =>
            supabase.from('alumnos_extra').select('paso_prueba').eq('alumno_id', userId).single(),
          )
          .then(({ data }) => data?.paso_prueba === true)
      : Promise.resolve(false);

  const [dehydratedState, esGraduado] = await Promise.all([prefetchPromise, pasoPruebaPromise]);

  return (
    <DashboardLayoutClient profile={profile} esGraduado={esGraduado} dehydratedState={dehydratedState}>
      {children}
    </DashboardLayoutClient>
  );
}