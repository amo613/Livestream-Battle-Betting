'use client';
// Duell-Panel: zwei Farbflächen mit schräger Naht, die dem Preis folgt; je Seite Name, Punkte und die
// große Wahrscheinlichkeit (der Held, Regel 1). Oben die Uhr-Kachel. Alles tickt, nichts verschiebt sich.
import { voidReasonText } from '../feed/settled.ts';
import { useEffect, useRef, useState } from 'react';
import type { BattleSummary, MarketState } from '@cbm/domain/types';
import { Num } from '../../components/num.tsx';
import { countdownTone, fmtClock, fmtInt } from '../../lib/fmt.ts';
import { regionName } from '../feed/regions.ts';
import styles from './battle.module.css';

const pct = (v: number) => String(Math.round(v));

/** Flash bei Score-Sprung (Regel 10): Klasse für ~1 s setzen, wenn der Score der Seite springt. */
const useFlash = (score: number, otherScore: number): boolean => {
  const prev = useRef(score);
  const [on, setOn] = useState(false);
  useEffect(() => {
    const delta = score - prev.current;
    prev.current = score;
    const total = score + otherScore;
    if (delta > 0 && total > 0 && delta >= Math.max(200, total * 0.03)) {
      setOn(true);
      const t = setTimeout(() => setOn(false), 1000);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [score, otherScore]);
  return on;
};

const name = (c: BattleSummary['creatorA']) => c.nickname || c.displayId;

export function Duel({ battle, market, tauS }: { battle: BattleSummary; market: MarketState | null; tauS: number }) {
  const pA = market ? market.priceABps / 100 : 50;
  const pB = 100 - pA;
  // Naht: 14 %…86 % der Breite, damit beide Seiten immer lesbar bleiben
  const seam = 14 + pA * 0.72;
  const tone = countdownTone(tauS);
  const flashA = useFlash(battle.scoreA, battle.scoreB);
  const flashB = useFlash(battle.scoreB, battle.scoreA);
  const running = battle.status === 'running';

  const state = !running
    ? battle.status === 'void'
      ? { text: `Refunded · ${voidReasonText(battle.voidReason)}`, cls: styles.stateOff }
      : battle.status === 'resolved'
        ? { text: `${battle.winner === 'A' ? name(battle.creatorA) : name(battle.creatorB)} wins`, cls: styles.stateOn }
        : { text: 'Ended · awaiting result', cls: styles.stateOff }
    : !market
      ? { text: 'No market', cls: styles.stateOff }
      : market.status === 'suspended'
        ? { text: 'Trading paused', cls: styles.stateWarn }
        : { text: 'Trading open', cls: styles.stateOn };

  return (
    <section className={styles.duel} style={{ '--seam': `${seam}%` } as React.CSSProperties} aria-label="Scoreboard">
      <div className={styles.duelA} />
      <div className={styles.duelSeam} />
      <div className={styles.duelB} />

      <div className={styles.duelLeft}>
        <div className={styles.duelTag}>
          <span className={`${styles.sideTag} side-a`}>Side A</span>
          <span className={`${styles.points} num ${flashA ? styles.flash : ''}`}>{fmtInt(battle.scoreA)} pts</span>
        </div>
        <div className={`display ${styles.duelName}`}>{name(battle.creatorA)}</div>
        <div className={styles.duelNum}>
          <Num value={pA} format={pct} minCh={2} className={`display ${styles.big}`} />
          <span className={styles.pctSign}>%</span>
        </div>
      </div>

      <div className={styles.duelRight}>
        <div className={styles.duelNum}>
          <Num value={pB} format={pct} minCh={2} className={`display ${styles.big}`} />
          <span className={styles.pctSign}>%</span>
        </div>
        <div className={`display ${styles.duelName}`}>{name(battle.creatorB)}</div>
        <div className={`${styles.duelTag} ${styles.duelTagRight}`}>
          <span className={`${styles.points} num ${flashB ? styles.flash : ''}`}>{fmtInt(battle.scoreB)} pts</span>
          <span className={`${styles.sideTag} side-b`}>Side B</span>
        </div>
      </div>

      <div className={styles.clockTile}>
        <span className="label">{running ? 'Left' : 'Result'}</span>
        <span className={`${styles.clock} num ${tone === 'warn' ? styles.clockWarn : tone === 'critical' ? styles.clockCritical : ''}`}>
          {running ? fmtClock(tauS) : battle.status === 'void' ? 'VOID' : 'END'}
        </span>
        <span className={styles.clockSep} aria-hidden />
        <span className={`${styles.state} ${state.cls}`}>{state.text}</span>
        {market && <span className={styles.tick}>Tick #{market.tickId}</span>}
        {battle.regions.length > 0 && (
          <span className={styles.region} title={battle.regions.map(regionName).join(', ')}>
            {battle.regions.join(' · ')}
          </span>
        )}
      </div>
    </section>
  );
}
