// Creator-Seite: Profil (TikTok), Bilanz (unsere Battles), Elo-Rang, eigener P&L, letzte Battles, „live now“ aus dem Store.
import Link from 'next/link';
import type { CreatorPage } from '../../lib/api-types.ts';
import { fmtCompact, fmtDateTime, fmtE6Signed, fmtInt, pnlClass } from '../../lib/fmt.ts';
import { CreatorEarningsPanel } from './creator-earnings.tsx';
import { LiveNow } from './live-now.tsx';
import styles from './creator.module.css';

const OUTCOME: Record<string, { text: string; cls: string }> = {
  win: { text: 'Win', cls: 'pos' },
  loss: { text: 'Loss', cls: 'neg' },
  void: { text: 'Void', cls: 'faint' },
};

export function CreatorView({ data }: { data: CreatorPage }) {
  const { creator, rank, record, myPnlE6, battles, earnings, earningsUnavailable, unclaimedExpiresInDays } = data;
  const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;
  const rate = record.winRate == null ? '–' : `${Math.round(record.winRate * 100)} %`;
  const streak = record.streak === 0 ? '–' : record.streak > 0 ? `W${record.streak}` : `L${-record.streak}`;
  return (
    <div className="stack" style={{ gap: 26 }}>
      <header className={styles.head}>
        {creator.avatarLarge || creator.avatar ? (
          <img src={creator.avatarLarge ?? creator.avatar ?? ''} alt="" className={styles.avatar} />
        ) : (
          <span className={`${styles.avatar} mono`} aria-hidden>
            {(creator.nickname || creator.displayId).slice(0, 1).toUpperCase()}
          </span>
        )}
        <div className={styles.title}>
          <h1 className="display display-l">
            {creator.nickname || creator.displayId}
            {creator.verified && (
              <span className="chip chip-tag" style={{ marginLeft: 10, verticalAlign: 'middle' }} title="Verified creator: earns from trading fees on their battles">
                ✓ verified
              </span>
            )}
          </h1>
          <div className="meta">
            <a href={`https://www.tiktok.com/@${creator.displayId}/live`} target="_blank" rel="noreferrer">
              @{creator.displayId}
            </a>
            {creator.followers != null && <span> · {fmtCompact(creator.followers)} followers</span>}
          </div>
          {creator.bio && <p className={styles.bio}>{creator.bio}</p>}
          <LiveNow userId={creator.userId} />
          {unclaimedExpiresInDays != null && (
            <div className="meta" style={{ marginTop: 6 }}>
              This creator has unclaimed earnings that expire in {days(unclaimedExpiresInDays)}. Is this you? Verify your profile on <Link href="/account">/account</Link>.
            </div>
          )}
        </div>
      </header>

      {earnings && <CreatorEarningsPanel creatorId={creator.userId} handle={creator.displayId} ownerAddress={earnings.ownerAddress} earnings={earnings} />}
      {earningsUnavailable && (
        <section className="panel" aria-label="Your creator earnings">
          <span className="neg">Your earnings could not be read from the chain right now. Reload in a moment.</span>
        </section>
      )}

      <div className="strip">
        <div>
          <div className="label">Elo</div>
          <div className="value">
            {fmtInt(creator.rating)}
            {rank != null && <span className="meta"> · #{rank}</span>}
          </div>
        </div>
        <div>
          <div className="label">Record</div>
          <div className="value">
            {record.wins}–{record.losses}
            {record.voids > 0 && <span className="meta"> · {record.voids} void</span>}
          </div>
        </div>
        <div>
          <div className="label">Win rate</div>
          <div className="value">{rate}</div>
        </div>
        <div>
          <div className="label">Streak</div>
          <div className={`value ${record.streak > 0 ? 'pos' : record.streak < 0 ? 'neg' : 'ghost'}`}>{streak}</div>
        </div>
        <div>
          <div className="label">Your P&amp;L</div>
          <div className={`value ${myPnlE6 == null ? 'ghost' : pnlClass(BigInt(myPnlE6))}`}>{myPnlE6 == null ? '–' : fmtE6Signed(BigInt(myPnlE6))}</div>
        </div>
      </div>

      <section>
        <h2 className="display display-s" style={{ marginBottom: 14 }}>
          Last battles
        </h2>
        {battles.length === 0 ? (
          <div className="meta">No battle recorded yet. The first one appears as soon as we see this creator in a PK battle.</div>
        ) : (
          <div className="scroll-x">
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>When</th>
                  <th>Opponent</th>
                  <th className="r">Score</th>
                  <th>Result</th>
                  <th>Market</th>
                </tr>
              </thead>
              <tbody>
                {battles.map((b) => {
                  const o = b.outcome ? OUTCOME[b.outcome] : null;
                  return (
                    <tr key={b.battleId}>
                      <td className="num muted">{fmtDateTime(b.detectedMs)}</td>
                      <td>{b.opponent ? <Link href={`/c/${b.opponent.displayId}`}>@{b.opponent.displayId}</Link> : <span className="faint">unknown</span>}</td>
                      <td className="r num">
                        {fmtInt(b.myScore)} : {fmtInt(b.oppScore)}
                      </td>
                      <td className={o ? o.cls : 'faint'}>{o ? o.text : b.status === 'running' ? 'Live' : 'Pending'}</td>
                      <td>{b.hadMarket ? <Link href={`/b/${b.battleId}`}>open</Link> : <span className="faint">–</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
