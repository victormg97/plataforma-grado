import type { UserRol } from '@/lib/supabase/types';
import { getRolRedirectPath } from '@/lib/auth/helpers';

/**
 * Ruta de inicio para un rol ya conocido (por la cookie firmada o por profiles).
 * Devuelve null cuando no hay rol: el proxy debe consultar `profiles` o dejar pasar.
 */
export function redirectPathFromRole(rol: UserRol | null | undefined): string | null {
  return rol ? getRolRedirectPath(rol) : null;
}
