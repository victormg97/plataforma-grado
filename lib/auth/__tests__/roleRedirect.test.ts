import { describe, it, expect } from 'vitest';
import { signRoleCookie, verifyRoleCookie } from '../roleCookie';
import { redirectPathFromRole } from '../roleRedirect';

const SECRET = 'test-secret';
const USER = '11111111-1111-1111-1111-111111111111';

describe('redirectPathFromRole', () => {
  it('con cookie firmada valida redirige directo al inicio del rol', async () => {
    const cookie = await signRoleCookie('profesor', USER, SECRET);
    const rol = await verifyRoleCookie(cookie!, USER, SECRET);
    expect(redirectPathFromRole(rol)).toBe('/profesor');
  });

  it('sin cookie o con cookie invalida no decide (el proxy consulta profiles)', async () => {
    expect(redirectPathFromRole(await verifyRoleCookie(undefined, USER, SECRET))).toBeNull();
    const cookie = (await signRoleCookie('admin', USER, SECRET))!;
    const otroUsuario = await verifyRoleCookie(cookie, '22222222-2222-2222-2222-222222222222', SECRET);
    expect(redirectPathFromRole(otroUsuario)).toBeNull();
  });

  it('mapea cada rol a su ruta', () => {
    expect(redirectPathFromRole('admin')).toBe('/admin');
    expect(redirectPathFromRole('alumno')).toBe('/alumno');
    expect(redirectPathFromRole('lector')).toBe('/lector');
  });
});
