import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { NextRequest } from 'next/server';

type Ctx = {
  enlace: Record<string, unknown> | null;
  consumido: unknown[];
  updateUserById: Mock<(...a: unknown[]) => Promise<unknown>>;
};
const ctx: Ctx = { enlace: null, consumido: [], updateUserById: vi.fn() as Ctx['updateUserById'] };
let userCreatedAt = new Date().toISOString();

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      exchangeCodeForSession: async () => ({
        data: { user: { id: 'u1', email: '', created_at: userCreatedAt, app_metadata: {}, user_metadata: {} } },
        error: null,
      }),
      signOut: async () => ({}),
    },
  }),
}));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (tabla: string) => {
      let op = 'select';
      let single = false;
      const b: Record<string, unknown> = {};
      const self = () => b;
      b.select = (...a: unknown[]) => {
        if (op !== 'update') op = 'select';
        void a;
        return b;
      };
      b.update = () => {
        op = 'update';
        return b;
      };
      b.insert = async () => ({ error: null });
      b.eq = self;
      b.limit = self;
      b.maybeSingle = () => {
        single = true;
        return Promise.resolve({ data: tabla === 'enlaces_invitacion' ? ctx.enlace : null });
      };
      b.then = (resolve: (v: unknown) => unknown) => {
        void single;
        if (tabla === 'enlaces_invitacion') {
          return resolve({ data: op === 'update' ? [{ id: 'e1' }] : ctx.consumido });
        }
        return resolve({ data: null });
      };
      return b;
    },
    auth: { admin: { updateUserById: (...a: unknown[]) => ctx.updateUserById(...a), deleteUser: async () => ({}) } },
  }),
}));

vi.mock('@/lib/email/emailService', () => ({ sendNotificationEmail: vi.fn(async () => 'enviado') }));

import { GET } from '../route';

function llamar(query = 'code=abc&inv=COD') {
  return GET(new NextRequest(`https://app.example.cl/api/auth/registro/callback?${query}`));
}

describe('GET /api/auth/registro/callback (Google)', () => {
  beforeEach(() => {
    ctx.enlace = { id: 'e1', tipo: 'lector', estado: 'activo', eliminado: false, profesor_asignado: null };
    ctx.consumido = [];
    ctx.updateUserById = vi.fn() as Ctx['updateUserById'];
    userCreatedAt = new Date().toISOString();
    vi.restoreAllMocks();
  });

  it('reintenta el marcador una vez y redirige al dashboard', async () => {
    ctx.updateUserById
      .mockResolvedValueOnce({ error: { message: 'fallo' } })
      .mockResolvedValueOnce({ error: null });
    const res = await llamar();
    expect(ctx.updateUserById).toHaveBeenCalledTimes(2);
    expect(res.headers.get('location')).toBe('https://app.example.cl/lector');
  });

  it('si falla las dos veces registra el error y sigue sin lanzar', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    ctx.updateUserById.mockResolvedValue({ error: { message: 'fallo' } });
    const res = await llamar();
    expect(ctx.updateUserById).toHaveBeenCalledTimes(2);
    expect(spy).toHaveBeenCalled();
    expect(res.headers.get('location')).toBe('https://app.example.cl/lector');
  });

  it('enlace ya consumido por el usuario redirige con error=expirado', async () => {
    ctx.consumido = [{ id: 'e0' }];
    const res = await llamar();
    expect(res.headers.get('location')).toBe('https://app.example.cl/registro/COD?error=expirado');
    expect(ctx.updateUserById).not.toHaveBeenCalled();
  });

  it('enlace invalido redirige con error=invalido', async () => {
    ctx.enlace = null;
    const res = await llamar();
    expect(res.headers.get('location')).toBe('https://app.example.cl/registro/COD?error=invalido');
  });
});