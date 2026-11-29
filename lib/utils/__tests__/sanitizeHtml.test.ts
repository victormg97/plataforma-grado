import { describe, it, expect } from 'vitest';
import { sanitizeHtml } from '../sanitizeHtml';

describe('sanitizeHtml', () => {
  it('elimina <script> y su contenido', () => {
    const out = sanitizeHtml('<p>hola</p><script>alert(1)</script>');
    expect(out).not.toContain('script');
    expect(out).not.toContain('alert');
    expect(out).toContain('<p>hola</p>');
  });

  it('elimina atributos de evento como onerror=', () => {
    const out = sanitizeHtml('<p onclick="x()">a</p><img src=x onerror="alert(1)">');
    expect(out).not.toMatch(/onerror|onclick|<img/i);
  });

  it('conserva el formato permitido', () => {
    const html = '<p>a <strong>b</strong> <em>c</em></p><ul><li>x</li></ul><ol><li>y</li></ol>';
    expect(sanitizeHtml(html)).toBe(html);
  });

  it('conserva enlaces con href seguro y descarta javascript:', () => {
    expect(sanitizeHtml('<a href="https://example.com">ok</a>')).toContain('href="https://example.com"');
    expect(sanitizeHtml('<a href="javascript:alert(1)">mal</a>')).not.toContain('javascript');
  });
});
