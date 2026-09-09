import type { Metadata } from 'next';
import Link from 'next/link';
import { fmtCompact, fmtInt } from '../../lib/fmt.ts';
import { readTopCreators } from '../../lib/creators.ts';
import styles from '../leaderboard/leaderboard.module.css';

export const metadata: Metadata = { title: 'Creators' };
export const dynamic = 'force-dynamic';

export default async function CreatorsPage() {
  const rows = await readTopCreators();
  return (
    <main style={{ maxWidth: 940 }}>
      <div className={styles.head}>
        <h1 className="display display-l">Creators</h1>
        <span className="meta">
          Elo from recorded PK battles · <Link href="/leaderboard">trader leaderboard</Link>
        </span>
      </div>
      <div className="scroll-x">
        <div className={styles.table}>
          <div className={styles.cols}>
            <div>#</div>
            <div>Creator</div>
            <div className={styles.r}>Elo</div>
            <div className={styles.r}>Wins</div>
            <div className={styles.r}>Battles</div>
          </div>
          {rows.map((c, i) => (
            <div key={c.userId} className={styles.row}>
              <div className={`display ${styles.rank} ${i < 3 ? '' : 'ghost'}`}>{i + 1}</div>
              <div className={styles.addr}>
                <Link href={`/c/${c.displayId}`}>@{c.displayId}</Link>
                {c.verified && (
                  <span className="chip chip-tag" title="Verified creator" aria-label="Verified creator" role="img">
                    ✓
                  </span>
                )}
                {c.followers != null && <span className="meta">{fmtCompact(c.followers)}</span>}
              </div>
              <div className={`num ${styles.r} ${styles.pnl}`}>{fmtInt(c.rating)}</div>
              <div className={`num ${styles.r} muted`}>{c.wins}</div>
              <div className={`num ${styles.r} muted`}>{c.battles}</div>
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}
