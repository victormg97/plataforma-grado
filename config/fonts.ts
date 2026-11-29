import { Playfair_Display, DM_Sans } from 'next/font/google';
import { tenantConfig } from '@/config';

// ─── Pre-registered font instances (static strings required by next/font/google) ─
// Solo se instancian las fuentes que usan los tenants (Playfair Display + DM Sans):
// cada instancia a nivel de módulo emite un <link rel=preload> en todas las páginas.
// Para agregar otra fuente, instánciala aquí y regístrala en el mapa correspondiente.

const playfairDisplay = Playfair_Display({
  variable: '--font-display',
  subsets: ['latin'],
  display: 'swap',
});

const dmSans = DM_Sans({
  variable: '--font-body',
  subsets: ['latin'],
  display: 'swap',
});

// ─── Font registry: maps Google Font names to their instances ─────────────────

type FontInstance = typeof playfairDisplay;

const displayFontsMap: Record<string, FontInstance> = {
  'Playfair Display': playfairDisplay,
};

const bodyFontsMap: Record<string, FontInstance> = {
  'DM Sans': dmSans,
};

// ─── Font resolution ─────────────────────────────────────────────────────────

export interface TenantFonts {
  display: FontInstance;
  body: FontInstance;
}

/**
 * Resuelve las fuentes del tenant activo.
 * Si el tenant no define fuentes o la fuente no está en el registro,
 * se usan Playfair Display (display) y DM Sans (body) por defecto.
 */
export function getTenantFonts(): TenantFonts {
  const displayName = tenantConfig.fonts?.display || 'Playfair Display';
  const bodyName = tenantConfig.fonts?.body || 'DM Sans';

  const display = displayFontsMap[displayName] || playfairDisplay;
  const body = bodyFontsMap[bodyName] || dmSans;

  return { display, body };
}

/** Lista de fuentes display soportadas */
export const supportedDisplayFonts = Object.keys(displayFontsMap);

/** Lista de fuentes body soportadas */
export const supportedBodyFonts = Object.keys(bodyFontsMap);
