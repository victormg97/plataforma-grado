import { cache } from 'react';
import { createClient } from '@/lib/supabase/server';
import type { Profile } from '@/lib/supabase/types';

/**
 * Sesion + perfil del request actual. Envuelto en React cache(): el layout del
 * dashboard y los layouts de seccion comparten una sola consulta getUser + profiles.
 * La autorizacion por rol NO depende de la cookie x-user-rol.
 */
export const getSessionProfile = cache(
  async (): Promise<{ userId: string; profile: Profile } | null> => {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return null;

    const { data: profile } = await supabase.from('profiles').select('*').eq('id', user.id).single();
    if (!profile) return null;

    return { userId: user.id, profile: profile as Profile };
  },
);