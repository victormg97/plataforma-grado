import { describe, expect, it } from 'vitest';
import { escaparVariablesTexto, sustituirVariables } from '../variables';

const PAYLOADS = [
  '<script>alert(1)</script>',
  '<img src=x onerror=alert(1)>',
  '<svg/onload=alert(1)>',
  '<a href="javascript:alert(1)">x</a>',
  '<iframe src="https://evil.example"></iframe>',
  '<p onclick="alert(1)">x</p>',
  '<scr<script>ipt>alert(1)</scr</script>ipt>',
  '<style>body{background:url(javascript:alert(1))}</style>',
  '<img src=x onerror=alert(1)',
];

// Only real markup is a risk; escaped text such as &lt;img onerror=... is inert.
const RIESGOS = /<\s*(script|img|svg|iframe|style|object|embed)|<[^>]*\son\w+\s*=|href="?\s*javascript:/i;

describe('escaparVariablesTexto: HTML editable por usuarios', () => {
  for (const payload of PAYLOADS) {
    it(`sanea descripcion_clase y contenido_nota: ${payload.slice(0, 40)}`, () => {
      const out = escaparVariablesTexto({ descripcion_clase: payload, contenido_nota: payload });
      expect(out.descripcion_clase).not.toMatch(RIESGOS);
      expect(out.contenido_nota).not.toMatch(RIESGOS);
    });
  }
  it('conserva el formato basico permitido', () => {
    const out = escaparVariablesTexto({ contenido_nota: '<p>Revisar <strong>art. 5</strong></p><ul><li>uno</li></ul>' });
    expect(out.contenido_nota).toBe('<p>Revisar <strong>art. 5</strong></p><ul><li>uno</li></ul>');
  });
  it('un enlace javascript: dentro de la descripcion pierde el href', () => {
    const out = escaparVariablesTexto({ descripcion_clase: '<a href="javascript:alert(1)">clic</a>' });
    expect(out.descripcion_clase).not.toContain('javascript');
  });
});

describe('escaparVariablesTexto: texto plano y enlaces', () => {
  it('escapa nombres, titulos, notas y fechas', () => {
    const out = escaparVariablesTexto({
      nombre_destinatario: '<b>x</b>',
      titulo_clase: '"><script>alert(1)</script>',
      nota_alumno: '<img src=x onerror=alert(1)>',
      fecha: '<i>',
      comision_profesores: 'A <b>B</b>',
    });
    for (const v of Object.values(out)) expect(v).not.toMatch(/[<>"]/);
  });
  it('valida enlaces: solo http(s)/mailto y sin comillas sin escapar', () => {
    const out = escaparVariablesTexto({
      enlace_conexion: 'javascript:alert(1)',
      enlace_clase: 'https://app.example.cl/alumno/horario?id=1&nota_id=2',
      enlace_acceso: 'https://x.cl/"><script>alert(1)</script>',
    });
    expect(out.enlace_conexion).toBe('');
    expect(out.enlace_clase).toBe('https://app.example.cl/alumno/horario?id=1&amp;nota_id=2');
    expect(out.enlace_acceso).not.toMatch(/[<>"]/);
  });
  it('no modifica valores no string ni el objeto original', () => {
    const original = { titulo_clase: '<b>', fecha: undefined };
    const out = escaparVariablesTexto(original);
    expect(original.titulo_clase).toBe('<b>');
    expect(out.fecha).toBeUndefined();
  });
});

describe('sustituirVariables con valores saneados', () => {
  it('el HTML resultante no contiene vectores XSS', () => {
    const plantilla =
      '<td>{descripcion_clase}</td><td>{contenido_nota}</td><a href="{enlace_clase}">{titulo_clase}</a><td>{enlace_conexion}</td>';
    const valores = escaparVariablesTexto({
      descripcion_clase: '<img src=x onerror=alert(1)><b>ok</b>',
      contenido_nota: '<script>alert(1)</script><p>nota</p>',
      enlace_clase: 'javascript:alert(1)',
      titulo_clase: '<svg onload=alert(1)>',
      enlace_conexion: '" onclick="alert(1)',
    });
    const html = sustituirVariables(plantilla, valores);
    expect(html).not.toMatch(RIESGOS);
    expect(html).toContain('<b>ok</b>');
    expect(html).toContain('<p>nota</p>');
  });
});
