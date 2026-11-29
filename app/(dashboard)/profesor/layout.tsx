import { redirect } from 'next/navigation';
import { getSessionProfile } from '@/lib/auth/session';
import { getRolRedirectPath, getRequiredRoles } from '@/lib/auth/helpers';

// Autorizacion en servidor independiente de la cookie x-user-rol.
export default async function profesorLayout({ children }: { children: React.ReactNode }) {
  const session = await getSessionProfile();
  if (!session) redirect('/login');

  if (!getRequiredRoles('/profesor').includes(session.profile.rol)) {
    redirect(getRolRedirectPath(session.profile.rol));
  }

  return <>{children}</>;
}