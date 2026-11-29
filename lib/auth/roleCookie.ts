/**
 * Cookie de rol firmada (HMAC-SHA256) para que proxy.ts omita la consulta a `profiles`.
 * Formato: `${rol}.${userId}.${firma}`. La firma cubre `${rol}.${userId}` y usa un secreto
 * derivado de SUPABASE_SERVICE_ROLE_KEY (sin variable de entorno nueva). Sin secreto,
 * no se firma y la verificacion falla: el proxy cae a la consulta de `profiles`.
 * Usa WebCrypto, por lo que funciona en el runtime del proxy.
 */
import type { NextResponse } from 'next/server';
import type { UserRol } from '@/lib/supabase/types';

export const ROLE_COOKIE_NAME = 'x-user-rol';
const MAX_AGE_SECONDS = 60 * 60;
const VALID_ROLES: readonly string[] = ['admin', 'profesor', 'alumno', 'lector'];

const encoder = new TextEncoder();

async function getKey(secret: string): Promise<CryptoKey> {
  const material = await crypto.subtle.digest('SHA-256', encoder.encode(`x-user-rol:${secret}`));
  return crypto.subtle.importKey('raw', material, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}

function toBase64Url(bytes: ArrayBuffer): string {
  let bin = '';
  new Uint8Array(bytes).forEach((b) => {
    bin += String.fromCharCode(b);
  });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function computeSignature(payload: string, secret: string): Promise<string> {
  const key = await getKey(secret);
  return toBase64Url(await crypto.subtle.sign('HMAC', key, encoder.encode(payload)));
}

/** Comparacion en tiempo constante (longitud fija tras firmar ambos lados no es necesaria: se compara char a char). */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function getSecret(secret?: string): string | null {
  return secret ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? null;
}

export async function signRoleCookie(rol: UserRol, userId: string, secret?: string): Promise<string | null> {
  const s = getSecret(secret);
  if (!s) return null;
  const payload = `${rol}.${userId}`;
  return `${payload}.${await computeSignature(payload, s)}`;
}

/** Devuelve el rol si la firma es valida y el userId coincide; si no, null. */
export async function verifyRoleCookie(
  value: string | undefined,
  userId: string,
  secret?: string,
): Promise<UserRol | null> {
  const s = getSecret(secret);
  if (!value || !s) return null;
  const parts = value.split('.');
  if (parts.length !== 3) return null;
  const [rol, cookieUserId, signature] = parts;
  if (!VALID_ROLES.includes(rol) || cookieUserId !== userId) return null;
  const expected = await computeSignature(`${rol}.${cookieUserId}`, s);
  return timingSafeEqual(signature, expected) ? (rol as UserRol) : null;
}

export async function setRoleCookie(response: NextResponse, rol: UserRol, userId: string): Promise<void> {
  const value = await signRoleCookie(rol, userId);
  if (!value) return;
  response.cookies.set(ROLE_COOKIE_NAME, value, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: MAX_AGE_SECONDS,
    path: '/',
  });
}

export function clearRoleCookie(response: NextResponse): void {
  response.cookies.set(ROLE_COOKIE_NAME, '', { maxAge: 0, path: '/' });
}
