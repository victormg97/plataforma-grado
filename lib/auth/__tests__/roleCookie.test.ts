import { describe, it, expect } from 'vitest';
import { signRoleCookie, verifyRoleCookie } from '../roleCookie';

const SECRET = 'test-secret';
const USER = '11111111-1111-1111-1111-111111111111';

describe('roleCookie', () => {
  it('acepta una firma correcta', async () => {
    const value = await signRoleCookie('alumno', USER, SECRET);
    expect(await verifyRoleCookie(value!, USER, SECRET)).toBe('alumno');
  });

  it('rechaza un rol alterado', async () => {
    const value = (await signRoleCookie('alumno', USER, SECRET))!;
    const tampered = value.replace(/^alumno/, 'admin');
    expect(await verifyRoleCookie(tampered, USER, SECRET)).toBeNull();
  });

  it('rechaza un userId distinto', async () => {
    const value = await signRoleCookie('admin', USER, SECRET);
    expect(await verifyRoleCookie(value!, '22222222-2222-2222-2222-222222222222', SECRET)).toBeNull();
  });

  it('rechaza el valor antiguo sin firma', async () => {
    expect(await verifyRoleCookie('admin', USER, SECRET)).toBeNull();
    expect(await verifyRoleCookie(`admin.${USER}`, USER, SECRET)).toBeNull();
  });

  it('rechaza una firma hecha con otro secreto', async () => {
    const value = await signRoleCookie('admin', USER, 'otro');
    expect(await verifyRoleCookie(value!, USER, SECRET)).toBeNull();
  });
});
