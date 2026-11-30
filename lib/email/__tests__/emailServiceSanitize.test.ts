import { beforeEach, describe, expect, it, vi } from 'vitest';

const enviados: Array<{ subject: string; html: string }> = [];
let plantilla: { asunto: string; cuerpo_html: string } | null = null;

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (tabla: string) => {
      const b: Record<string, unknown> = {};
      const self = () => b;
      b.select = self;
      b.eq = self;
      b.maybeSingle = async () => ({ data: tabla === 'email_plantillas' ? plantilla : null });
      b.insert = async () => ({ error: null });
      return b;
    },
  }),
}));
vi.mock('../resendClient', () => ({
  isEmailEnabled: () => true,
  getResendClient: () => ({
    emails: {
      send: async (m: { subject: string; html: string }) => {
        enviados.push(m);
        return { data: { id: '1' }, error: null };
      },
    },
  }),
}));
vi.mock('../recipientVerifier', () => ({ verificarDestinatario: () => ({ entregable: true }) }));
vi.mock('../emailRateLimit', () => ({
  checkEmailRateLimitOriginador: async () => ({ allowed: true }),
  checkEmailRateLimitDestinatario: async () => ({ allowed: true }),
}));

import { sendNotificationEmail } from '../emailService';

describe('sendNotificationEmail con plantilla personalizada maliciosa', () => {
  beforeEach(() => {
    enviados.length = 0;
  });

  it('envia el cuerpo sanitizado y conserva tablas, estilos y tokens', async () => {
    plantilla = {
      asunto: 'Hola {nombre_destinatario}',
      cuerpo_html:
        '<table style="width:100%"><tr><td onclick="alert(1)">Hola {nombre_destinatario}<script>alert(1)</script>' +
        '<img src="x" onerror="alert(1)"><a href="javascript:alert(1)" style="color:red">x</a></td></tr></table>',
    };
    const res = await sendNotificationEmail({
      tipo: 'confirmacion',
      originadorId: 'u1',
      destinatarioId: 'u2',
      destinatarioEmail: 'a@b.cl',
      destinatarioIdioma: 'es',
      variables: { nombre_destinatario: 'Ana' },
      horarioId: null,
      eventoId: 'ev1',
    } as never);
    expect(res).toBe('enviado');
    const html = enviados[0].html;
    expect(html).not.toMatch(/<script|onerror|onclick|javascript:/i);
    expect(html).toContain('<table style="width:100%">');
    expect(html).toContain('Hola Ana');
    expect(html).toContain('style="color:red"');
  });
});