import { describe, expect, it } from 'vitest';
import { isEligibleForRegistro, NEW_ACCOUNT_WINDOW_MS } from '../registroWindow';

const NOW = Date.parse('2026-01-01T12:00:00Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();

describe('isEligibleForRegistro', () => {
  it('accepts a fresh account', () => {
    expect(isEligibleForRegistro({ created_at: ago(60_000), app_metadata: {} }, NOW)).toBe(true);
  });

  it('rejects an account at or past the window', () => {
    expect(isEligibleForRegistro({ created_at: ago(NEW_ACCOUNT_WINDOW_MS) }, NOW)).toBe(false);
    expect(isEligibleForRegistro({ created_at: ago(NEW_ACCOUNT_WINDOW_MS + 1) }, NOW)).toBe(false);
  });

  it('rejects an account that already completed registration', () => {
    expect(isEligibleForRegistro({ created_at: ago(1000), app_metadata: { registro_completo: true } }, NOW)).toBe(false);
  });

  it('rejects when an invitation link already consumed by this user (marker write failed)', () => {
    expect(isEligibleForRegistro({ created_at: ago(1000), app_metadata: {} }, NOW, true)).toBe(false);
  });
  it('rejects a missing or invalid created_at', () => {
    expect(isEligibleForRegistro({}, NOW)).toBe(false);
    expect(isEligibleForRegistro({ created_at: 'not-a-date' }, NOW)).toBe(false);
  });
});