import { describe, it, expect } from 'vitest';
import { buildCsp } from './csp';

describe('buildCsp', () => {
  const prod = buildCsp(false);

  it('never allows unsafe-eval in production', () => {
    expect(prod).not.toContain('unsafe-eval');
  });

  it('allows unsafe-eval only in development', () => {
    expect(buildCsp(true)).toContain("'unsafe-eval'");
  });

  it('includes the required directives', () => {
    for (const d of ['script-src', 'connect-src', 'img-src', 'font-src', 'frame-src', 'object-src', 'base-uri', 'form-action', 'frame-ancestors']) {
      expect(prod).toContain(d);
    }
    expect(prod).toContain("object-src 'none'");
  });

  it('does not allow any https: frame', () => {
    const frame = prod.split('; ').find((p) => p.startsWith('frame-src'))!;
    expect(frame.split(' ')).not.toContain('https:');
  });
});
