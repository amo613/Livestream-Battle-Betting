'use client';
// Wahrscheinlichkeit P(A) als Liveline (Regel 8) mit 50-%-Linie und Markern (Ende, eigene Trades),
// darunter Momentum (Regel 9) und der Score-Verlauf A vs. B. 5:00-Fenster.
import { useMemo } from 'react';
import type { BattleSummary, MarketState } from '@cbm/domain/types';
import { LiveChart, type Marker } from '../../components/chart/live-chart.tsx';
import { fmtInt } from '../../lib/fmt.ts';
import type { OwnTrade } from '../trade/ticket.tsx';
import { Momentum, momentumBuckets } from './momentum.tsx';
import styles from './battle.module.css';

const SIDE_A = '#FF5C3A';
const SIDE_B = '#35E6E1';
const WINDOW_S = 300;

export function Charts({
  battle,
  market,
  history,
  trades,
}: {
  battle: BattleSummary;
  market: MarketState | null;
  history: { t: number; a: number; b: number }[];
  trades: OwnTrade[];
}) {
  const probData = useMemo(() => (market?.priceHistory ?? []).map((p) => ({ time: p.t / 1000, value: p.pA / 100 })), [market?.priceHistory]);
  const scoreA = useMemo(() => history.map((p) => ({ time: p.t / 1000, value: p.a })), [history]);
  const scoreB = useMemo(() => history.map((p) => ({ time: p.t / 1000, value: p.b })), [history]);
  const markers = useMemo<Marker[]>(() => {
    const m: Marker[] = trades.map((t) => ({ time: t.t / 1000, label: t.kind === 'buy' ? 'Buy' : 'Sell', color: t.side === 'A' ? SIDE_A : SIDE_B }));
    if (battle.endMs) m.push({ time: battle.endMs / 1000, label: 'End' });
    return m;
  }, [trades, battle.endMs]);
  const paused = battle.status !== 'running';
  const push = momentumBuckets(history, history[history.length - 1]?.t ?? Date.now()).reduce((s, v) => s + v, 0);
  const nameA = battle.creatorA.nickname || battle.creatorA.displayId;

  return (
    <section className={styles.charts}>
      <div className={styles.sectionHead}>
        <h2 className="display display-m">
          Probability
          <br />
          <span className="side-a">{nameA}</span> wins
        </h2>
        <span className="meta">{market ? `Window 5:00 · Y fixed 0–100 · Tick #${market.tickId} · Model ${Math.round(market.pModelBps / 100)} %` : 'No market'}</span>
      </div>
      {market ? (
        <LiveChart
          data={probData}
          value={market.priceABps / 100}
          color={SIDE_A}
          window={WINDOW_S}
          yDomain={[0, 100]}
          referenceLine={{ value: 50, label: '50 %' }}
          markers={markers}
          paused={paused}
          momentum={false}
          formatValue={(v) => `${Math.round(v)} %`}
          emptyText="No prices yet"
          padding={{ right: 72, left: 8 }}
          style={{ height: 330 }}
        />
      ) : (
        <div className="empty">
          <div className="display">No market</div>
          <div className="meta">No market has been opened for this battle.</div>
        </div>
      )}

      <div className={styles.micro}>
        <div>
          <div className={styles.microHead}>
            <span className="label">Momentum</span>
            <span className={`meta ${push > 0 ? 'side-a' : push < 0 ? 'side-b' : ''}`}>{push > 0 ? 'A pushing' : push < 0 ? 'B pushing' : 'Even'}</span>
          </div>
          <div className={styles.momentum}>
            <Momentum history={history} />
          </div>
        </div>
        <div>
          <div className={styles.microHead}>
            <span className="label">Score</span>
            <span className="meta">
              <span className="side-a">{fmtInt(battle.scoreA)}</span>
              <span className="ghost"> / </span>
              <span className="side-b">{fmtInt(battle.scoreB)}</span>
            </span>
          </div>
          <LiveChart
            data={scoreA}
            value={battle.scoreA}
            series={[
              { id: 'A', data: scoreA, value: battle.scoreA, color: SIDE_A, label: 'A' },
              { id: 'B', data: scoreB, value: battle.scoreB, color: SIDE_B, label: 'B' },
            ]}
            window={WINDOW_S}
            paused={paused}
            formatValue={fmtInt}
            emptyText="No scores yet"
            grid={false}
            badge={false}
            timeAxis={false}
            scrub={false}
            seriesToggleCompact
            padding={{ right: 8, left: 0, top: 4, bottom: 4 }}
            style={{ height: 62 }}
          />
        </div>
      </div>
    </section>
  );
}
