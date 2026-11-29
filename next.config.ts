import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./i18n/request.ts");

const isDev = process.env.NODE_ENV === 'development';

// CSP enforced: subconjunto seguro que no puede romper la app.
const CSP_ENFORCED = [
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'self'",
  "form-action 'self'",
  'upgrade-insecure-requests',
].join('; ');

// CSP completa en modo Report-Only. Sin nonce a proposito: un nonce por request obliga a
// renderizar TODAS las rutas de forma dinamica (se perderia el landing estatico/ISR), asi que
// se permite 'unsafe-inline' para los scripts inline de Next. Para PROMOVERLA a enforced:
// revisar en produccion la consola (violaciones "Report-Only"), ajustar origenes y mover esta
// cadena a la cabecera 'Content-Security-Policy' (idealmente luego migrar a nonce + strict-dynamic).
const CSP_REPORT_ONLY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'" + (isDev ? " 'unsafe-eval'" : "") + " https://va.vercel-scripts.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://*.supabase.co",
  "font-src 'self' data:",
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://vitals.vercel-insights.com https://va.vercel-scripts.com",
  "worker-src 'self' blob:",
  "frame-src 'self' blob: https:",
  "media-src 'self' blob: https://*.supabase.co",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'self'",
  "form-action 'self'",
].join('; ');

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
  // Solo features validas (Chrome rechaza run-ad-auction, join-ad-interest-group, etc.)
  {
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
  },
  { key: 'Content-Security-Policy', value: CSP_ENFORCED },
  { key: 'Content-Security-Policy-Report-Only', value: CSP_REPORT_ONLY },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{ source: '/(.*)', headers: securityHeaders }];
  },
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "*.supabase.co",
        pathname: "/storage/v1/object/public/**",
      },
    ],
  },
  experimental: {
    // Router cache de paginas dinamicas 30 s (Next 16 usa 0): volver a una pagina reciente es
    // instantaneo. Las mutaciones usan router.refresh()/revalidatePath, que invalidan este cache.
    staleTimes: { dynamic: 30 },
    // Tree-shake barrel files from heavy libs — reduces JS bundle sent to client
    optimizePackageImports: [
      'lucide-react',
      'date-fns',
      'recharts',
      'framer-motion',
      '@tiptap/react',
      '@tiptap/starter-kit',
      'react-icons',
      '@fullcalendar/react',
      '@fullcalendar/daygrid',
      '@fullcalendar/timegrid',
      '@fullcalendar/list',
      '@fullcalendar/interaction',
    ],
  },
  webpack: (config) => {
    // Required for @pdfslick/react — resolves canvas dependency used by pdfjs-dist
    config.resolve.alias.canvas = false;
    return config;
  },
};

export default withNextIntl(nextConfig);
