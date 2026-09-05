import type { NextConfig } from 'next';
import { join } from 'node:path';

const nextConfig: NextConfig = {
  // @cbm/domain und @cbm/db werden als TS-Quelle konsumiert — Next transpiliert sie mit.
  transpilePackages: ['@cbm/domain', '@cbm/db'],
  // @anchor-lang/core hat keine `exports`-Map: gebündelt nähme Webpack den ESM-Build
  // (kein Default-Export, kein `Wallet`). Serverseitig nativ laden = derselbe CJS-Build,
  // den tsx (Engine, Scripts) und Vitest sehen. (Gotcha aus Solana-Stock-Comparison.)
  serverExternalPackages: ['@anchor-lang/core'],
  // Monorepo-Root explizit (in ~ liegt eine fremde package-lock.json,
  // die Nexts Workspace-Erkennung sonst verwirrt).
  outputFileTracingRoot: join(__dirname, '../..'),
  // Privy importiert seinen Farcaster-Mini-App-Connector optional; ohne das
  // optionale Peer-Paket warnt webpack bei jedem Build. Wir nutzen kein
  // Farcaster — Modul bewusst leer auflösen statt ungenutzte Pakete zu installieren.
  webpack: (config) => {
    config.resolve.alias = {
      ...config.resolve.alias,
      '@farcaster/mini-app-solana': false,
    };
    return config;
  },
};

export default nextConfig;
