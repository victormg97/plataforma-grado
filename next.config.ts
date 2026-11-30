import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

import { buildCsp } from "./lib/security/csp";
const withNextIntl = createNextIntlPlugin("./i18n/request.ts");

const isDev = process.env.NODE_ENV === 'development';

// CSP enforced (see lib/security/csp.ts). Sin nonce a proposito: ver el comentario del modulo.
const CSP = buildCsp(isDev);

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  // Google login uses redirects (signInWithOAuth), no popup: popups opened by this page keep working.
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin-allow-popups' },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
  // Solo features validas (Chrome rechaza run-ad-auction, join-ad-interest-group, etc.)
  {
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
  },
  { key: 'Content-Security-Policy', value: CSP },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [
      { source: '/(.*)', headers: securityHeaders },
      // API responses carry personal data: never store them in shared caches.
      // Public cacheable endpoints (landing plans, legal texts) are excluded.
      {
        source: '/api/:path((?!landing/|legal/).*)',
        headers: [{ key: 'Cache-Control', value: 'private, no-store' }],
      },
    ];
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
