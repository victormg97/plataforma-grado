import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getInternalApplyToken, isInternalApplyRequest } from '../internalApply';

const ORIGINAL = process.env.SUPABASE_SERVICE_ROLE_KEY;

describe('internalApply token', () => {
  beforeEach(() => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  });
  afterEach(() => {
    if (ORIGINAL === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = ORIGINAL;
  });

  it('accepts the token it generates', () => {
    expect(isInternalApplyRequest(getInternalApplyToken())).toBe(true);
  });

  it('is deterministic for the same secret and differs for another one', () => {
    const a = getInternalApplyToken();
    expect(getInternalApplyToken()).toBe(a);
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'other-key';
    expect(getInternalApplyToken()).not.toBe(a);
  });

  it('rejects the legacy header value, empty and wrong tokens', () => {
    expect(isInternalApplyRequest('1')).toBe(false);
    expect(isInternalApplyRequest('')).toBe(false);
    expect(isInternalApplyRequest(null)).toBe(false);
    expect(isInternalApplyRequest('0'.repeat(64))).toBe(false);
  });

  it('refuses everything when the secret is missing', () => {
    const token = getInternalApplyToken();
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    expect(getInternalApplyToken()).toBeNull();
    expect(isInternalApplyRequest(token)).toBe(false);
  });
});