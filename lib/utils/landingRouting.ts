export type LandingRootDecision =
  | 'rewrite-landing' // "/" sirve el landing (rewrite interno a /landing)
  | 'redirect-dashboard' // "/" con usuario: ir al dashboard según rol (si no hay perfil, se aplica el fallback)
  | 'redirect-login' // "/" sin usuario en tenant sin landing
  | 'redirect-root' // "/landing" -> "/" (308, conserva query)
  | 'none';

interface ResolveLandingRootInput {
  pathname: string;
  landingHabilitado: boolean;
  hasUser: boolean;
  usuarioLogeadoVeLanding: boolean;
}

/** "/landing" y "/landing/" (con landing habilitado) se redirigen a la raíz. */
export function isLegacyLandingPath(pathname: string): boolean {
  return pathname === '/landing' || pathname === '/landing/';
}

/**
 * Decide qué hacer con "/" y con la ruta legada "/landing". Función pura:
 * las consultas a la base de datos (rol del perfil) las hace el proxy.
 */
export function resolveLandingRoot({
  pathname,
  landingHabilitado,
  hasUser,
  usuarioLogeadoVeLanding,
}: ResolveLandingRootInput): LandingRootDecision {
  if (landingHabilitado && isLegacyLandingPath(pathname)) return 'redirect-root';
  if (pathname !== '/') return 'none';

  if (landingHabilitado) {
    if (hasUser && !usuarioLogeadoVeLanding) return 'redirect-dashboard';
    return 'rewrite-landing';
  }

  return hasUser ? 'redirect-dashboard' : 'redirect-login';
}
