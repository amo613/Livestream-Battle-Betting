import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { Archivo, Martian_Mono } from 'next/font/google';
import { SessionRefresher } from '../features/account/session-refresher.tsx';
import { primaryViewerWallet } from '../features/account/wallets.ts';
import { Nav, Ticker } from '../components/nav.tsx';
import { LiveProvider } from '../lib/live-store.tsx';
import { readNavStats } from '../lib/reads.ts';
import { hasPrivySession, sessionViewer } from '../lib/session.ts';
import './globals.css';
import styles from './layout.module.css';

// Archivo (variable Breite: Headlines bei wdth 62) und Martian Mono (Zahlen, Labels), Redesign 05.09.2026.
const archivo = Archivo({ variable: '--font-archivo', subsets: ['latin'], axes: ['wdth'], display: 'swap' });
const martian = Martian_Mono({ variable: '--font-martian', subsets: ['latin'], display: 'swap' });

export const metadata: Metadata = {
  title: { default: 'Battle Markets', template: '%s · Battle Markets' },
  description: 'Live prediction markets on TikTok LIVE battles. Who wins? Trade while the score moves.',
};

export const viewport: Viewport = { themeColor: '#0a0a09', width: 'device-width', initialScale: 1 };

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Privy lebt in einem eigenen React-Root (lib/privy-service.ts) und wird nur bei Aktionen
  // geladen. Der Header kommt deshalb vom Server: verifiziertes Identity-Token ⇒ Konto-Kachel;
  // sonst „Sign in“, das den Root nachlädt.
  const [session, viewer] = await Promise.all([hasPrivySession(), sessionViewer()]);
  const wallet = viewer ? primaryViewerWallet(viewer.wallets) : null;
  // Ohne DB bleibt die Seite bedienbar (Chain-Pfade brauchen sie nicht), nur die Navi-Zahl fehlt
  const stats = viewer ? await readNavStats(viewer.wallets.map((w) => w.address)).catch(() => null) : null;

  return (
    <html lang="en" className={`${archivo.variable} ${martian.variable}`}>
      <body>
        <LiveProvider>
          <Ticker address={wallet?.address ?? null} />
          <Nav address={wallet?.address ?? null} rank={stats?.rank ?? null} realizedE6={stats?.realizedE6 ?? null} />
          {session && !viewer && <SessionRefresher />}
          {children}
          <footer className={styles.footer}>
            <span>Oracle: own polling of TikTok webcast endpoints · Settlement: Solana devnet</span>
            <span>Not investment advice. Markets can void (refund at cost).</span>
          </footer>
        </LiveProvider>
      </body>
    </html>
  );
}
