// Content-Security-Policy builder. No nonce on purpose: a per-request nonce forces dynamic
// rendering of every page (the static/ISR landing would be lost) and Next inline bootstrap
// scripts, JsonLd and the layout theme style need inline execution. 'unsafe-eval' is only
// allowed in development (React/Next dev tooling). Future work: nonce + 'strict-dynamic'.

const SUPABASE_HTTP = 'https://*.supabase.co';
const SUPABASE_WS = 'wss://*.supabase.co';
const VERCEL_SCRIPTS = 'https://va.vercel-scripts.com';
const VERCEL_VITALS = 'https://vitals.vercel-insights.com';

// Video embeds supported by RecursoPreviewModal (getEmbedUrl) plus signed Supabase PDFs.
const FRAME_SOURCES = [
  "'self'",
  'blob:',
  SUPABASE_HTTP,
  'https://www.youtube.com',
  'https://www.youtube-nocookie.com',
  'https://player.vimeo.com',
];

export function buildCsp(isDev: boolean): string {
  return [
    "default-src 'self'",
    ["script-src 'self' 'unsafe-inline'", isDev ? "'unsafe-eval'" : '', VERCEL_SCRIPTS]
      .filter(Boolean)
      .join(' '),
    // TipTap, FullCalendar, framer-motion and the theme style in app/layout.tsx need inline styles.
    "style-src 'self' 'unsafe-inline'",
    // https: because profiles.avatar_url is a free-form URL (app/api/perfil/route.ts).
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    `connect-src 'self' ${SUPABASE_HTTP} ${SUPABASE_WS} ${VERCEL_VITALS} ${VERCEL_SCRIPTS}`,
    "worker-src 'self' blob:",
    `frame-src ${FRAME_SOURCES.join(' ')}`,
    `media-src 'self' blob: ${SUPABASE_HTTP}`,
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'self'",
    "form-action 'self'",
    'upgrade-insecure-requests',
  ].join('; ');
}
