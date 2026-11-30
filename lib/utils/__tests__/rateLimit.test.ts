import { describe, it, expect } from 'vitest';
import { isSensitivePath, isSensitiveRequest, SENSITIVE_LIMIT } from '../rateLimit';

describe('rateLimit helpers', () => {
  it('uses 60 requests per window', () => {
    expect(SENSITIVE_LIMIT).toBe(60);
  });

  it('does not count GET on /api/auth/setup', () => {
    expect(isSensitiveRequest('/api/auth/setup', 'GET')).toBe(false);
    expect(isSensitiveRequest('/api/auth/setup', 'HEAD')).toBe(false);
  });

  it('counts POST on /api/auth/setup', () => {
    expect(isSensitiveRequest('/api/auth/setup', 'POST')).toBe(true);
  });

  it('counts every method on the other sensitive paths', () => {
    expect(isSensitiveRequest('/api/registro', 'POST')).toBe(true);
    expect(isSensitiveRequest('/api/registro/validar', 'GET')).toBe(true);
    expect(isSensitiveRequest('/api/referidos/validate', 'POST')).toBe(true);
  });

  it('ignores unrelated paths', () => {
    expect(isSensitivePath('/api/horarios')).toBe(false);
    expect(isSensitiveRequest('/api/horarios', 'POST')).toBe(false);
  });
});