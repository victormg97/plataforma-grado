import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn() }));
vi.mock('@/lib/email/resendClient', () => ({ isEmailEnabled: () => false, getResendClient: () => null }));

import { sustituirTokens } from '../servicio';
import type { VariablesNuevaActividad } from '../variables';

const vars: VariablesNuevaActividad = {
  nombre_destinatario: 'Ana',
  titulo_actividad: '<script>alert(1)</script> "Clase" & más',
  categoria: 'Clase',
  fecha: '01/01/2030',
  hora_inicio: '10:00',
  hora_fin: '11:00',
  lugar: '<img src=x onerror=alert(1)>',
  enlace_conexion: 'javascript:alert(1)',
  enlace_agenda: 'https://app.example.cl/agenda?a=1&b="x"',
};

describe('sustituirTokens', () => {
  it('en el cuerpo (htmlSeguro) escapa titulo, lugar y enlaces', () => {
    const out = sustituirTokens(
      '<p>{titulo_actividad}</p><p>{lugar}</p><a href="{enlace_conexion}">c</a><a href="{enlace_agenda}">a</a>',
      vars,
      true,
    );
    expect(out).not.toMatch(/<script|<img/);
    expect(out).toContain('&lt;script&gt;');
    expect(out).toContain('&quot;Clase&quot; &amp; más');
    expect(out).toContain('<a href="">c</a>');
    expect(out).toContain('href="https://app.example.cl/agenda?a=1&amp;b=&quot;x&quot;"');
  });

  it('en el asunto (htmlSeguro false) no escapa', () => {
    expect(sustituirTokens('{titulo_actividad} - {lugar}', vars, false)).toBe(
      `${vars.titulo_actividad} - ${vars.lugar}`,
    );
  });

  it('un token desconocido se deja tal cual', () => {
    expect(sustituirTokens('{nombre_destinatario} {desconocido}', vars, true)).toBe('Ana {desconocido}');
  });
});