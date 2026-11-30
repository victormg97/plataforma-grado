import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { fakeSupabase, type FakeOptions } from './fakeSupabase';

const state = vi.hoisted(() => ({
  server: null as unknown,
  admin: null as unknown,
  sendNotificationEmail: vi.fn(async () => 'enviado'),
}));

vi.mock('@/lib/supabase/server', () => ({ createClient: async () => state.server }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => state.admin }));
vi.mock('@/lib/email/emailService', () => ({ sendNotificationEmail: state.sendNotificationEmail }));

import { POST as postHorario } from '../horarios/route';
import { PATCH as patchHorario } from '../horarios/[id]/route';
import { PATCH as patchFicha } from '../alumnos/[id]/ficha/route';
import { POST as postNota } from '../notas-clase/route';

function setServer(opts: FakeOptions) {
  const fake = fakeSupabase(opts);
  state.server = fake.client;
  return fake;
}

function req(method: string, body: unknown) {
  return new NextRequest('http://localhost/api/test', {
    method,
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  });
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  state.sendNotificationEmail.mockClear();
  // Admin client used by POST /api/horarios: email disabled so no background work runs.
  state.admin = fakeSupabase({
    userId: 'admin-client',
    tables: { profiles: { data: { enviar_correo_al_asignar: false } } },
  }).client;
});

describe('POST /api/horarios', () => {
  const body = {
    alumno_id: 'alu',
    titulo: 'Clase',
    fecha: '2099-01-01',
    hora_inicio: '10:00',
    hora_fin: '11:00',
  };

  it.each(['alumno', 'lector'])('responde 403 para %s', async (rol) => {
    const { calls } = setServer({ userId: 'u1', rol });
    const res = await postHorario(req('POST', body));
    expect(res.status).toBe(403);
    expect(calls.some((c) => c.op === 'insert')).toBe(false);
  });

  it.each(['profesor', 'admin'])('responde 201 para %s', async (rol) => {
    setServer({ userId: 'u1', rol, tables: { horarios: { data: { id: 'h1', titulo: 'Clase' } } } });
    const res = await postHorario(req('POST', body));
    expect(res.status).toBe(201);
  });
});

describe('PATCH /api/alumnos/[id]/ficha con activo', () => {
  it.each(['profesor', 'alumno'])('responde 403 para %s', async (rol) => {
    const { calls } = setServer({ userId: 'u1', rol });
    const res = await patchFicha(req('PATCH', { activo: false }), params('alu'));
    expect(res.status).toBe(403);
    expect(calls.some((c) => c.table === 'profiles' && c.op === 'update')).toBe(false);
  });

  it('permite a admin', async () => {
    const { calls } = setServer({ userId: 'u1', rol: 'admin' });
    const res = await patchFicha(req('PATCH', { activo: false }), params('alu'));
    expect(res.status).toBe(200);
    expect(calls.some((c) => c.table === 'profiles' && c.op === 'update')).toBe(true);
  });
});

describe('PATCH /api/horarios/[id]', () => {
  const horarios = { data: { id: 'sim', profesor_id: 'owner' } };
  const body = { titulo: 'T', descripcion: 'nueva', alumno_id: 'otro-alumno', profesor_id: 'otro-prof', es_prueba: true };

  it('la comision edita descripcion pero no alumno_id/profesor_id', async () => {
    const { calls, rpcCalls } = setServer({
      userId: 'comis',
      rol: 'profesor',
      tables: { horarios },
      rpc: { is_simulacion_profesor: { data: true } },
    });
    const res = await patchHorario(req('PATCH', body), params('sim'));
    expect(res.status).toBe(200);
    expect(rpcCalls).toEqual([{ fn: 'is_simulacion_profesor', args: { p_horario_id: 'sim' } }]);
    const update = calls.find((c) => c.table === 'horarios' && c.op === 'update')?.payload as Record<string, unknown>;
    expect(update.descripcion).toBe('nueva');
    expect(update).not.toHaveProperty('alumno_id');
    expect(update).not.toHaveProperty('profesor_id');
    expect(calls.some((c) => c.table === 'pruebas')).toBe(false);
  });

  it('profesor ajeno recibe 403', async () => {
    const { calls } = setServer({
      userId: 'ajeno',
      rol: 'profesor',
      tables: { horarios },
      rpc: { is_simulacion_profesor: { data: false } },
    });
    const res = await patchHorario(req('PATCH', body), params('sim'));
    expect(res.status).toBe(403);
    expect(calls.some((c) => c.op === 'update')).toBe(false);
  });

  it('tenant sin migracion 164 (rpc con error) recibe 403', async () => {
    setServer({ userId: 'ajeno', rol: 'profesor', tables: { horarios } });
    const res = await patchHorario(req('PATCH', body), params('sim'));
    expect(res.status).toBe(403);
  });

  it('alumno recibe 403 sin consultar la rpc', async () => {
    const { rpcCalls } = setServer({
      userId: 'alu',
      rol: 'alumno',
      tables: { horarios },
      rpc: { is_simulacion_profesor: { data: true } },
    });
    const res = await patchHorario(req('PATCH', body), params('sim'));
    expect(res.status).toBe(403);
    expect(rpcCalls).toHaveLength(0);
  });

  it('el dueno actualiza todos los campos', async () => {
    const { calls } = setServer({ userId: 'owner', rol: 'profesor', tables: { horarios } });
    const res = await patchHorario(req('PATCH', body), params('sim'));
    expect(res.status).toBe(200);
    const update = calls.find((c) => c.table === 'horarios' && c.op === 'update')?.payload as Record<string, unknown>;
    expect(update.alumno_id).toBe('otro-alumno');
  });
});

describe('POST /api/notas-clase', () => {
  const horario = { id: 'sim', alumno_id: 'alu', profesor_id: 'owner' };
  const contenido = '<p>Hola</p><script>alert(1)</script><img src="x" onerror="alert(1)">';
  const tables = { horarios: { data: horario }, notas_clase: { data: { id: 'n1' } } };

  it('la comision de la simulacion crea la nota (201) y el correo sale sanitizado', async () => {
    setServer({
      userId: 'comis',
      rol: 'profesor',
      tables,
      rpc: { is_simulacion_profesor: { data: true } },
    });
    const res = await postNota(req('POST', { horario_id: 'sim', contenido }));
    expect(res.status).toBe(201);
    expect(state.sendNotificationEmail).toHaveBeenCalledTimes(1);
    const arg = state.sendNotificationEmail.mock.calls[0] as unknown as [{ variables: { contenido_nota: string } }];
    const html = arg[0].variables.contenido_nota;
    expect(html).toContain('Hola');
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/onerror/i);
  });

  it('profesor ajeno recibe 403', async () => {
    const { calls } = setServer({
      userId: 'ajeno',
      rol: 'profesor',
      tables,
      rpc: { is_simulacion_profesor: { data: false } },
    });
    const res = await postNota(req('POST', { horario_id: 'sim', contenido }));
    expect(res.status).toBe(403);
    expect(calls.some((c) => c.table === 'notas_clase' && c.op === 'insert')).toBe(false);
  });

  it.each(['alumno', 'lector'])('%s ajeno recibe 403 sin consultar la rpc', async (rol) => {
    const { rpcCalls } = setServer({
      userId: 'otro',
      rol,
      tables,
      rpc: { is_simulacion_profesor: { data: true } },
    });
    const res = await postNota(req('POST', { horario_id: 'sim', contenido }));
    expect(res.status).toBe(403);
    expect(rpcCalls).toHaveLength(0);
    expect(state.sendNotificationEmail).not.toHaveBeenCalled();
  });

  it('el alumno de la clase crea nota sin disparar correo', async () => {
    setServer({ userId: 'alu', rol: 'alumno', tables });
    const res = await postNota(req('POST', { horario_id: 'sim', contenido: 'hola' }));
    expect(res.status).toBe(201);
    expect(state.sendNotificationEmail).not.toHaveBeenCalled();
  });
});
