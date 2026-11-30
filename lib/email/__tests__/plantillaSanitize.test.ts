import { describe, expect, it } from 'vitest';
import { sanitizarPlantillaCorreo, validarHrefsCorreo } from '../escape';
import { getDefaultTemplate } from '../templates';
import { TIPOS_CORREO } from '@/lib/validations/emailPlantilla.schema';

function contar(html: string, re: RegExp): number {
  return (html.match(re) ?? []).length;
}

describe('sanitizarPlantillaCorreo: plantillas por defecto', () => {
  for (const tipo of TIPOS_CORREO) {
    for (const idioma of ['es', 'en']) {
      it(`conserva estructura de ${tipo}/${idioma}`, () => {
        const original = getDefaultTemplate(tipo, idioma).cuerpoHtml;
        const out = sanitizarPlantillaCorreo(original);
        expect(contar(out, /<table\b/g)).toBe(contar(original, /<table\b/g));
        expect(contar(out, /<\/table>/g)).toBe(contar(original, /<\/table>/g));
        expect(contar(out, /\sstyle="/g)).toBe(contar(original, /\sstyle="/g));
        expect(contar(out, /<a\b/g)).toBe(contar(original, /<a\b/g));
        expect(contar(out, /\shref="/g)).toBe(contar(original, /\shref="/g));
        expect(out.match(/\{[a-z_]+\}/g) ?? []).toEqual(original.match(/\{[a-z_]+\}/g) ?? []);
        expect(out).toContain('<!DOCTYPE html>');
      });
    }
  }
});

describe('sanitizarPlantillaCorreo: payloads', () => {
  const RIESGOS = /<\s*(script|iframe|form|svg|base|object|embed|style)\b|\son\w+\s*=|javascript:|data:|expression\(/i;
  const PAYLOADS = [
    '<script>alert(1)</script><p>ok</p>',
    '<img src=x onerror=alert(1)>',
    '<img src="x" onerror="alert(1)">',
    '<p onclick="alert(1)">x</p>',
    '<a href="javascript:alert(1)">x</a>',
    '<a href="JaVaScRiPt:alert(1)">x</a>',
    '<a href="java&#115;cript:alert(1)">x</a>',
    '<a href="java&Tab;script:alert(1)">x</a>',
    '<a href=" \tjavascript:alert(1)">x</a>',
    '<img src="javascript:alert(1)">',
    '<img src="data:text/html;base64,PHNjcmlwdD4=">',
    '<p style="background:url(javascript:alert(1))">x</p>',
    '<p style="width:expression(alert(1))">x</p>',
    '<iframe src="https://evil.example"></iframe>',
    '<form action="https://evil.example"><input name=a></form>',
    '<svg onload=alert(1)></svg>',
    '<svg/onload=alert(1)>',
    '<base href="https://evil.example/">',
    '<SCRIPT>alert(1)</SCRIPT>',
    '<ScRiPt >alert(1)</sCrIpT>',
    '<scr<script>ipt>alert(1)</scr</script>ipt>',
    '<script>alert(1)',
    '<img src=x onerror=alert(1)',
    '<style>@import "https://evil.example";</style>',
    '<meta http-equiv="refresh" content="0;url=https://evil.example">',
  ];
  for (const payload of PAYLOADS) {
    it(`neutraliza: ${payload.slice(0, 50)}`, () => {
      const out = sanitizarPlantillaCorreo(`<table><tr><td>${payload}</td></tr></table>`);
      expect(out).not.toMatch(RIESGOS);
      expect(out).not.toMatch(/<meta[^>]*refresh/i);
      expect(out).toContain('<table>');
    });
  }

  it('conserva tokens, estilos seguros y enlaces con token', () => {
    const out = sanitizarPlantillaCorreo(
      '<a href="{enlace_clase}" style="color:#fff;background:url(https://x.cl/a.png)">{titulo_clase}</a><td style="padding:8px;width:expression(1)">x</td>',
    );
    expect(out).toContain('href="{enlace_clase}"');
    expect(out).toContain('{titulo_clase}');
    expect(out).toContain('color:#fff;background:url(https://x.cl/a.png)');
    expect(out).toContain('style="padding:8px"');
  });

  it('descarta la declaracion con url no http(s) o barra invertida', () => {
    const out = sanitizarPlantillaCorreo('<p style="color:red;background:url(data:image/png;base64,AA);margin:\\0 0">x</p>');
    expect(out).toBe('<p style="color:red">x</p>');
  });

  it('deja href http(s), mailto, tel y #', () => {
    for (const href of ['https://a.cl/x?y=1', 'mailto:a@b.cl', 'tel:+56911111111', '#top']) {
      expect(sanitizarPlantillaCorreo(`<a href="${href}">x</a>`)).toContain(`href="${href}"`);
    }
  });

  it('escapa un < suelto en texto', () => {
    expect(sanitizarPlantillaCorreo('a < b <p>x</p>')).toBe('a &lt; b <p>x</p>');
  });
});

describe('hrefs con token mas texto', () => {
  const href = (html: string) => sanitizarPlantillaCorreo(html);
  it('conserva token de URL con query o ruta', () => {
    expect(href('<a href="{enlace_clase}?x=1">x</a>')).toContain('href="{enlace_clase}?x=1"');
    expect(href('<a href="{app_url}/path/a">x</a>')).toContain('href="{app_url}/path/a"');
    expect(href('<a href="https://a.cl/?u={enlace_clase}&v={fecha}">x</a>')).toContain('href="https://a.cl/?u={enlace_clase}&v={fecha}"');
    expect(href('<a href="mailto:{correo}">x</a>')).toContain('href="mailto:{correo}"');
  });
  it('rechaza token no-URL seguido de texto y esquemas peligrosos', () => {
    expect(href('<a href="{nombre_destinatario}:alert(1)">x</a>')).not.toContain('href');
    expect(href('<a href="javascript:{enlace_clase}">x</a>')).not.toContain('href');
    expect(href('<a href="data:text/html,{enlace_clase}">x</a>')).not.toContain('href');
    expect(href('<a href="{enlace_clase}" onclick="alert(1)">x</a>')).not.toMatch(/onclick/i);
    expect(href('<a href=\'{enlace_clase}" onmouseover="alert(1)\'>x</a>')).not.toMatch(/"\sonmouseover=/i);
  });
  it('validarHrefsCorreo quita hrefs finales peligrosos', () => {
    expect(validarHrefsCorreo('<a href="https://a.cl/?x=1">x</a>')).toContain('href="https://a.cl/?x=1"');
    expect(validarHrefsCorreo('<a href="mailto:a@b.cl">x</a>')).toContain('href="mailto:a@b.cl"');
    expect(validarHrefsCorreo('<a href="javascript:alert(1)">x</a>')).not.toContain('href');
    expect(validarHrefsCorreo('<a href="java&#115;cript:alert(1)">x</a>')).not.toContain('href');
    expect(validarHrefsCorreo('<a href="java&Tab;script:alert(1)">x</a>')).not.toContain('href');
    expect(validarHrefsCorreo('<a href="data:text/html;base64,AAAA">x</a>')).not.toContain('href');
    expect(validarHrefsCorreo('<a href="?x=1">x</a>')).not.toContain('href');
  });
  it('flujo completo: token vacio + javascript: no llega al correo', () => {
    const plantilla = sanitizarPlantillaCorreo('<a href="{enlace_clase}javascript:alert(1)">x</a>');
    const final = plantilla.split('{enlace_clase}').join('');
    expect(validarHrefsCorreo(final)).not.toMatch(/javascript:/i);
  });
});