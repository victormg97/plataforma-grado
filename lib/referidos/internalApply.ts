import { createHmac, timingSafeEqual } from 'crypto';

export const INTERNAL_APPLY_HEADER = 'x-internal-apply';

/**
 * Token for the in-process call from /api/registro to /api/referidos/apply.
 * Derived from SUPABASE_SERVICE_ROLE_KEY (same approach as the role cookie), so it is
 * stable across serverless instances and unknown to any external caller.
 * Returns null when the secret is missing: the internal call is then refused.
 */
export function getInternalApplyToken(): string | null {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) return null;
  return createHmac('sha256', secret).update('referidos-internal-apply').digest('hex');
}

export function isInternalApplyRequest(headerValue: string | null): boolean {
  const expected = getInternalApplyToken();
  if (!expected || !headerValue) return false;
  const a = Buffer.from(headerValue);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}