'use client';
// Shell-Navigation (Redesign 05.09.2026): Ticker mit Live-Zahlen, Nav-Kacheln mit Meta-Wert
// (aktive Kachel säuregelb), auf Mobile dieselben sechs Einträge als Bottom-Bar. Live-Zahlen
// (getrackte Battles, Top-Battle) kommen aus dem Live-Store, Rang und P&L vom Server.
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { SignInButton } from '../features/account/sign-in-button.tsx';
import { shortAddress } from '../features/account/wallets.ts';
import { fmtE6Signed } from '../lib/fmt.ts';
import { useLive } from '../lib/live-store.tsx';
import styles from '../app/layout.module.css';

const useLiveCounts = () => {
  const { battles, markets } = useLive();
  const list = Object.values(battles);
  const running = list.filter((b) => b.status === 'running');
  const top = [...running].sort((x, y) => y.viewers - x.viewers)[0] ?? null;
  const open = Object.values(markets).filter((m) => m.status === 'open' || m.status === 'suspended').length;
  return { tracked: list.length, open, top };
};

export function Ticker({ address }: { address: string | null }) {
  const { tracked, open } = useLiveCounts();
  const items = ['Devnet · all play money (tUSDC)', 'Faucet 1,000 tUSDC + 0.25 SOL', `${tracked} battles tracked`, `${open} markets open`, 'Results settle automatically', 'Not investment advice'];
  const text = items.join(' · ');
  return (
    <div className={styles.ticker}>
      <div className={styles.tickerTrack}>
        <div className={styles.tickerRun} aria-hidden>
          <span>{text}</span>
          <span>{text}</span>
        </div>
      </div>
      {address ? (
        <Link href="/account" className={styles.tickerWallet}>
          <span className={styles.walletDot} aria-hidden />
          {shortAddress(address)}
        </Link>
      ) : (
        <SignInButton className={styles.tickerWallet} label="Sign in" />
      )}
    </div>
  );
}

export function Nav({ address, rank, realizedE6 }: { address: string | null; rank: number | null; realizedE6: string | null }) {
  const pathname = usePathname();
  const { tracked, top } = useLiveCounts();
  const items = [
    { href: '/', label: 'Feed', meta: String(tracked), active: pathname === '/' },
    { href: top ? `/b/${top.battleId}` : '/', label: 'Battle', meta: 'live', active: pathname.startsWith('/b/') },
    { href: '/vault', label: 'Vault', meta: 'LP', active: pathname === '/vault' },
    { href: '/leaderboard', label: 'Rank', meta: rank ? `#${rank}` : '–', active: pathname === '/leaderboard' },
    { href: '/me', label: 'Positions', meta: realizedE6 ? fmtE6Signed(BigInt(realizedE6)) : '–', active: pathname === '/me' },
    { href: '/account', label: 'Account', meta: address ? address.slice(0, 4) : 'sign in', active: pathname === '/account' },
  ];
  return (
    <>
      <nav className={styles.nav}>
        <Link href="/" className={styles.mark}>
          <span className="live-dot" aria-hidden />
          <span className={styles.markText}>Battle Markets</span>
        </Link>
        {items.map((it) => (
          <Link key={it.label} href={it.href} className={`${styles.tile} ${it.active ? styles.tileActive : ''}`}>
            <span className={styles.tileLabel}>{it.label}</span>
            <span className={styles.tileMeta}>{it.meta}</span>
          </Link>
        ))}
      </nav>
      <nav className={styles.bottom} aria-label="Mobile">
        {items.map((it) => (
          <Link key={it.label} href={it.href} className={`${styles.tab} ${it.active ? styles.tabActive : ''}`}>
            {it.label}
          </Link>
        ))}
      </nav>
    </>
  );
}
