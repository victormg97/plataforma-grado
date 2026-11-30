import { describe, expect, it } from 'vitest';
import { escaparTextoHtml, sanitizarHtmlCorreo, sanitizarUrlCorreo } from '../escape';

describe('escaparTextoHtml', () => {
  it('escapes markup and quotes', () => {
    expect(escaparTextoHtml(`<img src=x onerror="a()"> & 'x'`)).toBe(
      '&lt;img src=x onerror=&quot;a()&quot;&gt; &amp; &#39;x&#39;',
    );
  });
});

describe('sanitizarUrlCorreo', () => {
  it('keeps http(s) and mailto links, escaping attribute characters', () => {
    expect(sanitizarUrlCorreo('https://meet.example.com/a?b=1&c=2')).toBe('https://meet.example.com/a?b=1&amp;c=2');
    expect(sanitizarUrlCorreo('mailto:a@b.cl')).toBe('mailto:a@b.cl');
  });
  it('drops dangerous schemes, including obfuscated ones', () => {
    expect(sanitizarUrlCorreo('javascript:alert(1)')).toBe('');
    expect(sanitizarUrlCorreo('  JaVaScRiPt:alert(1)')).toBe('');
    expect(sanitizarUrlCorreo('java\tscript:alert(1)')).toBe('');
    expect(sanitizarUrlCorreo('data:text/html,<script>alert(1)</script>')).toBe('');
    expect(sanitizarUrlCorreo('//evil.example/x')).toBe('');
    expect(sanitizarUrlCorreo('')).toBe('');
  });
  it('cannot break out of an href attribute', () => {
    const out = sanitizarUrlCorreo('https://a.cl/"onmouseover="alert(1)');
    expect(out).not.toContain('"');
    expect(out).toContain('&quot;');
  });
});

describe('sanitizarHtmlCorreo', () => {
  it('keeps basic formatting', () => {
    expect(sanitizarHtmlCorreo('<p>Hola <strong>mundo</strong></p>')).toBe('<p>Hola <strong>mundo</strong></p>');
  });
});
