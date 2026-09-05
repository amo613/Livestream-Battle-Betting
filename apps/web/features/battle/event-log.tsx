'use client';
// Ereignisse aus dem, was wir wissen: Erkennung, Markt, Score-Sprünge, eigene Trades, Ergebnis.
// Das jüngste Ereignis steht groß und trägt „NEW“.
import type { BattleSummary, MarketState } from '@cbm/domain/types';
import { isScoreJump } from '@cbm/domain/rules/market';
import { fmtE6, fmtInt, fmtTime } from '../../lib/fmt.ts';
import type { OwnTrade } from '../trade/ticket.tsx';
import styles from './battle.module.css';

interface Entry {
  t: number;
  text: string;
  side?: 'A' | 'B';
}

export const buildEvents = (
  battle: BattleSummary,
  market: MarketState | null,
  history: { t: number; a: number; b: number }[],
  trades: OwnTrade[],
): Entry[] => {
  const out: Entry[] = [{ t: battle.detectedAt, text: 'Battle detected' }];
  if (battle.startMs) out.push({ t: battle.startMs, text: `Start · ${battle.durationS} s` });
  if (market) {
    const first = market.priceHistory[0];
    if (first) out.push({ t: first.t, text: `Market opened · P(A) ${Math.round(first.pA / 100)} %` });
  }
  for (let i = 1; i < history.length; i++) {
    const p = history[i]!;
    const q = history[i - 1]!;
    if (isScoreJump(q.a, q.b, p.a, p.b)) {
      const dA = p.a - q.a;
      const dB = p.b - q.b;
      out.push({ t: p.t, text: `Score jump ${dA >= dB ? `A +${fmtInt(dA)}` : `B +${fmtInt(dB)}`}`, side: dA >= dB ? 'A' : 'B' });
    }
  }
  for (const tr of trades) {
    out.push({
      t: tr.t,
      text: `${tr.kind === 'buy' ? 'Bought' : 'Sold'} ${fmtE6(tr.sharesE6, 1)} shares ${tr.side} for ${fmtE6(tr.collateralE6)} tUSDC${tr.signature ? '' : ' · pending'}`,
      side: tr.side,
    });
  }
  if (market?.status === 'suspended') out.push({ t: Date.now(), text: 'Trading paused' });
  if (battle.status === 'ended' && battle.endMs) out.push({ t: battle.endMs, text: 'Battle ended · awaiting result' });
  if (battle.status === 'resolved' && battle.endMs) out.push({ t: battle.endMs, text: `Resolved · ${battle.winner === 'A' ? battle.creatorA.nickname : battle.creatorB.nickname} wins`, side: battle.winner ?? undefined });
  if (battle.status === 'void') out.push({ t: battle.endMs ?? Date.now(), text: `Void (${battle.voidReason ?? 'unknown'}) · refund at cost` });
  return out.sort((x, y) => y.t - x.t);
};

export function EventLog({ battle, market, history, trades }: { battle: BattleSummary; market: MarketState | null; history: { t: number; a: number; b: number }[]; trades: OwnTrade[] }) {
  const all = buildEvents(battle, market, history, trades);
  const events = all.slice(0, 12);
  const since = all[all.length - 1]?.t ?? battle.detectedAt;
  return (
    <section className={styles.events}>
      <div>
        <h2 className="display display-m">
          What
          <br />
          happened
        </h2>
        <div className={`meta ${styles.eventsMeta}`}>
          {all.length} events
          <br />
          since {fmtTime(since)}
        </div>
      </div>
      <div>
        {events.map((e, i) => (
          <div key={`${e.t}-${i}`} className={`${styles.eventRow} ${i === 0 ? styles.eventFresh : ''}`}>
            <span className={`num ${styles.eventTime}`}>{fmtTime(e.t)}</span>
            <span className={`${styles.diamond} ${e.side === 'A' ? styles.diamondA : e.side === 'B' ? styles.diamondB : ''}`} aria-hidden />
            <span className={`${styles.eventText} ${e.side === 'A' ? 'side-a' : e.side === 'B' ? 'side-b' : ''}`}>{e.text}</span>
            {i === 0 && <span className={`chip chip-accent ${styles.eventNew}`}>New</span>}
          </div>
        ))}
      </div>
    </section>
  );
}
