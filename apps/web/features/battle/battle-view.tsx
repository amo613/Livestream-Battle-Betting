'use client';
// Battle-Seite (Redesign 05.09.2026): Duell-Panel (die Wahrscheinlichkeit ist der Held), Stream-Strip,
// Liveline-Chart, Momentum + Score, Ereignisse; rechts das angedockte Ticket. Unter 1040 px gestapelt.
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { BattleSummary, MarketState } from '@cbm/domain/types';
import type { PortfolioPosition } from '../../lib/api-types.ts';
import type { BattleState } from '../../lib/engine.ts';
import { fetchHistory } from './history.ts';
import { DEMO_BATTLE_ID, demoFixture } from '../../lib/fixtures.ts';
import { useLiveBattle } from '../../lib/live-store.tsx';
import { battleTauS } from '../../lib/fmt.ts';
import { Ticket, type OwnTrade } from '../trade/ticket.tsx';
import { Charts } from './charts.tsx';
import { Duel } from './duel.tsx';
import { EventLog } from './event-log.tsx';
import { VoidNotice, WinShare } from './void-notice.tsx';
import { Streams } from './streams.tsx';
import styles from './battle.module.css';

const useNow = (ms: number) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
};

export function BattleView({ battleId, viewerAddress, initialHoldings, initialState = null, canShare = false }: { battleId: string; viewerAddress: string | null; initialHoldings: PortfolioPosition[]; initialState?: BattleState | null; canShare?: boolean }) {
  // Erstzustand vom Server: Seite, Chart und Player stehen mit dem HTML, der Socket übernimmt danach (PLAN §15.6)
  const live = useLiveBattle(battleId, initialState);
  const isDemo = battleId === DEMO_BATTLE_ID;
  // Fixture erst nach dem Mount (Date.now() im Server-Render würde nicht zum Client passen).
  const [demo, setDemo] = useState<ReturnType<typeof demoFixture> | null>(null);
  useEffect(() => {
    if (isDemo) setDemo(demoFixture());
  }, [isDemo]);
  const battle: BattleSummary | null = demo?.battle ?? live.battle;
  const liveMarket: MarketState | null = demo?.market ?? live.market;
  const now = useNow(250);

  // Backfill: History der Engine (Snapshot trägt nur die letzten Punkte).
  const [backfill, setBackfill] = useState<{ history: BattleSummary['history']; priceHistory: MarketState['priceHistory'] } | null>(null);
  useEffect(() => {
    if (isDemo) return;
    let cancelled = false;
    fetchHistory(battleId).then((h) => {
      if (!cancelled && h) setBackfill(h);
    });
    return () => {
      cancelled = true;
    };
  }, [battleId, isDemo]);

  // Bestand kommt von der Chain (Server beim Öffnen, danach aus jeder Trade-Antwort); trades sind nur Marker.
  const [holdings, setHoldings] = useState<PortfolioPosition[]>(initialHoldings);
  const [trades, setTrades] = useState<OwnTrade[]>([]);

  if (!battle) {
    return (
      <div className="empty" style={{ margin: 28 }}>
        <div className="display">{isDemo ? 'Loading demo' : live.status === 'open' ? 'Not in the feed' : 'Connecting'}</div>
        <div className="meta">
          {isDemo ? 'One moment …' : live.status === 'open' ? 'This battle is no longer tracked.' : 'Waiting for the engine …'}{' '}
          <Link href="/" className="accent">
            Back to feed
          </Link>
        </div>
      </div>
    );
  }

  const history = mergeSeries(backfill?.history ?? [], battle.history, (p) => p.t);
  const market = liveMarket
    ? { ...liveMarket, priceHistory: mergeSeries(backfill?.priceHistory ?? [], liveMarket.priceHistory, (p) => p.t) }
    : null;
  const tauS = battleTauS(battle, now);

  return (
    <div className={styles.grid}>
      <div className={styles.main}>
        {isDemo && (
          <div className={styles.demo}>
            <span className="chip chip-accent">Demo</span>
            <span className="meta">Fixture without an engine connection. Numbers are made up, the layout is real.</span>
          </div>
        )}
        <Duel battle={battle} market={market} tauS={tauS} />
        <VoidNotice battle={battle} holdings={holdings} viewerAddress={viewerAddress} />
        <WinShare battle={battle} holdings={holdings} viewerAddress={viewerAddress} canShare={canShare} />
        <Streams battle={battle} />
        <Charts battle={battle} market={market} history={history} trades={trades} />
        <EventLog battle={battle} market={market} history={history} trades={trades} />
      </div>
      <aside className={styles.ticket}>
        <Ticket battle={battle} market={market} tauS={tauS} viewerAddress={viewerAddress} holdings={holdings} trades={trades} onHoldings={setHoldings} onTrade={(t) => setTrades((x) => [...x, t])} />
      </aside>
    </div>
  );
}

/** Backfill + Live-Punkte zusammenführen, nach Zeit dedupliziert und sortiert. */
function mergeSeries<T>(a: T[], b: T[], key: (p: T) => number): T[] {
  if (a.length === 0) return b;
  const map = new Map<number, T>();
  for (const p of a) map.set(key(p), p);
  for (const p of b) map.set(key(p), p);
  return [...map.values()].sort((x, y) => key(x) - key(y));
}
