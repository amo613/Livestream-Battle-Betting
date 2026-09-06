import type { Metadata } from 'next';
import Link from 'next/link';
import { primaryViewerWallet, shortAddress } from '../../features/account/wallets.ts';
import { solscanAccount } from '../../lib/cluster.ts';
import { fmtE6Signed, pnlClass } from '../../lib/fmt.ts';
import { readLeaderboard } from '../../lib/reads.ts';
import { sessionViewer } from '../../lib/session.ts';
import styles from './leaderboard.module.css';

export const metadata: Metadata = { title: 'Leaderboard' };
export const dynamic = 'force-dynamic';

export default async function LeaderboardPage({ searchParams }: { searchParams: Promise<{ period?: string }> }) {
  const sp = await searchParams;
  const period = sp.period === 'week' ? 'week' : 'all';
  const [{ rows }, viewer] = await Promise.all([readLeaderboard(period), sessionViewer()]);
  const mine = new Set(viewer?.wallets.map((w) => w.address) ?? []);
  const wallet = viewer ? primaryViewerWallet(viewer.wallets) : null;
  return (
    <main style={{ maxWidth: 940 }}>
      <div className={styles.head}>
        <h1 className="display display-l">Leaderboard</h1>
        <span className="meta">
          <Link href="/leaderboard" className={period === 'all' ? 'accent' : ''}>
            All time
          </Link>
          {' · '}
          <Link href="/leaderboard?period=week" className={period === 'week' ? 'accent' : ''}>
            This week
          </Link>
          {' · '}
          <Link href="/creators">creator ranking</Link>
        </span>
      </div>
      {rows.length === 0 ? (
        <div className="empty">
          <div className="display">Empty</div>
          <div className="meta">{period === 'week' ? 'Nothing settled this week yet. The week resets Monday 00:00 UTC.' : 'No resolved markets yet. The board fills with the first settlement.'}</div>
        </div>
      ) : (
        <div className="scroll-x">
          <div className={styles.table}>
            <div className={styles.cols}>
              <div>#</div>
              <div>Address</div>
              <div className={styles.r}>P&amp;L</div>
              <div className={styles.r}>Streak</div>
              <div className={styles.r}>Trades</div>
              <div className={styles.r}>Battles</div>
            </div>
            {rows.map((r) => {
              const me = mine.has(r.address);
              const pnl = BigInt(r.realizedPnlE6);
              return (
                <div key={r.address} className={`${styles.row} ${me ? styles.me : ''}`}>
                  <div className={`display ${styles.rank} ${me ? 'accent' : r.rank <= 3 ? '' : 'ghost'}`}>{r.rank}</div>
                  <div className={styles.addr}>
                    <a href={solscanAccount(r.address)} target="_blank" rel="noreferrer" className="num">
                      {shortAddress(r.address)}
                    </a>
                    {me && <span className="chip chip-accent">You</span>}
                  </div>
                  <div className={`num ${styles.r} ${styles.pnl} ${pnlClass(pnl)}`}>{fmtE6Signed(pnl)}</div>
                  <div className={`num ${styles.r} ${r.streak > 0 ? 'pos' : r.streak < 0 ? 'neg' : 'faint'}`}>{r.streak === 0 ? '–' : r.streak > 0 ? `W${r.streak}` : `L${-r.streak}`}</div>
                  <div className={`num ${styles.r} muted`}>{r.trades}</div>
                  <div className={`num ${styles.r} muted`}>{r.battles}</div>
                </div>
              );
            })}
          </div>
        </div>
      )}
      {wallet && !rows.some((r) => mine.has(r.address)) && <p className="meta" style={{ marginTop: 18 }}>You are not on the board yet. Trade a battle to appear here.</p>}
    </main>
  );
}
