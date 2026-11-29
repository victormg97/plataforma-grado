import { describe, it, expect } from 'vitest';
import { resolveLandingRoot } from '../landingRouting';

const base = { landingHabilitado: true, hasUser: false, usuarioLogeadoVeLanding: false };

describe('resolveLandingRoot', () => {
  it('sirve el landing en "/" sin usuario', () => {
    expect(resolveLandingRoot({ ...base, pathname: '/' })).toBe('rewrite-landing');
  });

  it('manda al dashboard si hay usuario y el tenant no le muestra el landing', () => {
    expect(resolveLandingRoot({ ...base, pathname: '/', hasUser: true })).toBe('redirect-dashboard');
  });

  it('sirve el landing a usuarios logeados si usuarioLogeadoVeLanding', () => {
    expect(
      resolveLandingRoot({ ...base, pathname: '/', hasUser: true, usuarioLogeadoVeLanding: true }),
    ).toBe('rewrite-landing');
  });

  it('sin landing: usuario -> dashboard, sin usuario -> login', () => {
    const off = { ...base, landingHabilitado: false };
    expect(resolveLandingRoot({ ...off, pathname: '/', hasUser: true })).toBe('redirect-dashboard');
    expect(resolveLandingRoot({ ...off, pathname: '/' })).toBe('redirect-login');
  });

  it('/landing y /landing/ redirigen a "/" con landing habilitado', () => {
    expect(resolveLandingRoot({ ...base, pathname: '/landing' })).toBe('redirect-root');
    expect(resolveLandingRoot({ ...base, pathname: '/landing/' })).toBe('redirect-root');
  });

  it('/landing sin landing habilitado no cambia', () => {
    expect(resolveLandingRoot({ ...base, landingHabilitado: false, pathname: '/landing' })).toBe('none');
  });

  it('otras rutas no cambian', () => {
    expect(resolveLandingRoot({ ...base, pathname: '/programas' })).toBe('none');
    expect(resolveLandingRoot({ ...base, pathname: '/login' })).toBe('none');
  });
});
