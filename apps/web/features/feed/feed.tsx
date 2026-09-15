'use client';
// Feed (Regel 13): eine Zeile pro Battle, in unter einer Sekunde lesbar. Sortiert nach
// Zuschauern. Sparkline nur, wenn die Zeile im Sichtbereich ist.
import Link from 'next/link';
import { memo, useEffect, useMemo, useState } from 'react';
import type { BattleSummary, MarketState } from '@cbm/domain/types';
import { Num } from '../../components/num.tsx';
import { battleTauS, countdownTone, fmtCents, fmtClock, fmtCompact, fmtE6, fmtInt } from '../../lib/fmt.ts';
import { useLive } from '../../lib/live-store.tsx';
import { Avatar } from '../battle/avatar.tsx';
import { regionCounts, regionName } from './regions.ts';
import { settledLabel, splitFeed } from './settled.ts';
import { Sparkline } from './sparkline.tsx';
import styles from './feed.module.css';

const useNow = (ms: number) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
};


const clockClass = (tauS: number) => {
  const tone = countdownTone(tauS);
  return tone === 'critical' ? styles.clockCritical : tone === 'warn' ? styles.clockWarn : '';
};

// memo: bei 20 Battles ändert ein Tick nur eine Zeile; ohne memo rendert jede Zeile je Nachricht neu
const Row = memo(function Row({ b, m, now }: { b: BattleSummary; m: MarketState | null; now: number }) {
  const total = b.scoreA + b.scoreB;
  const splitA = total > 0 ? (b.scoreA / total) * 100 : 50;
  const pA = m?.priceABps ?? null;
  const tau = battleTauS(b, now);
  const running = b.status === 'running';
  const status = running ? (m?.status === 'suspended' ? 'Paused' : 'Live') : settledLabel(b);
  return (
    <Link href={`/b/${b.battleId}`} className={styles.row}>
      <span className={styles.status}>
        {running && <span className="live-dot" aria-hidden />}
        <span>{status}</span>
      </span>
      <span className={`${styles.creator} ${styles.a}`}>
        <span className={styles.handle}>@{b.creatorA.displayId}</span>
        <Avatar creator={b.creatorA} side="A" size={32} />
      </span>
      <span className={`${styles.score} side-a`}>
        <Num value={b.scoreA} format={fmtInt} />
      </span>
      <span className={styles.split} aria-hidden>
        <span className={styles.splitA} style={{ width: `${splitA}%` }} />
      </span>
      <span className={`${styles.score} ${styles.scoreB} side-b`}>
        <Num value={b.scoreB} format={fmtInt} />
      </span>
      <span className={`${styles.creator} ${styles.b}`}>
        <Avatar creator={b.creatorB} side="B" size={32} />
        <span className={styles.handle}>@{b.creatorB.displayId}</span>
      </span>
      <span className={styles.prices}>
        {pA == null ? (
          <span className="chip chip-dashed">No market</span>
        ) : (
          <>
            <span className="chip chip-a">{fmtCents(pA)}</span>
            <span className="chip chip-b">{fmtCents(10_000 - pA)}</span>
          </>
        )}
      </span>
      <span className={`${styles.clock} num ${running ? clockClass(tau) : styles.clockOff}`}>{running ? fmtClock(tau) : '–'}</span>
      <span className={`${styles.viewers} num`}>{fmtCompact(b.viewers)}</span>
      <span className={styles.spark}>
        <Sparkline points={m?.priceHistory ?? []} value={pA} />
      </span>
    </Link>
  );
});

const REGION_KEY = 'cbm.feed.region';

export function Feed() {
  const { battles, markets, status, settled: remembered } = useLive();
  const now = useNow(1000);
  const { live, settled } = splitFeed(Object.values(battles), remembered, now);
  // Regionsfilter (PLAN §15.8): Feed-Region, in der der Room gefunden wurde; Auswahl bleibt im Browser
  const [region, setRegion] = useState<string | null>(null);
  useEffect(() => {
    try {
      setRegion(localStorage.getItem(REGION_KEY));
    } catch {}
  }, []);
  const pick = (r: string | null) => {
    setRegion(r);
    try {
      if (r) localStorage.setItem(REGION_KEY, r);
      else localStorage.removeItem(REGION_KEY);
    } catch {}
  };
  const counts = useMemo(() => regionCounts(live), [live]);
  const list = live.filter((b) => !region || b.regions.includes(region)).sort((x, y) => y.viewers - x.viewers);
  const open = Object.values(markets).filter((m) => m.status === 'open' || m.status === 'suspended');
  const atStake = open.reduce((s, m) => s + BigInt(m.collateralIn), 0n);
  const noMarket = list.filter((b) => b.status === 'running' && !markets[b.battleId]).length;

  return (
    <div className={styles.feed}>
      <header className={styles.hero}>
        <h1 className="display display-xl">
          Who
          <br />
          wins<span className={styles.q}>?</span>
        </h1>
        <div className={styles.tiles}>
          <div>
            <div className="label">Tracked</div>
            <div className="value">{list.length}</div>
          </div>
          <div>
            <div className="label">Markets open</div>
            <div className={`value ${styles.tileAccent}`}>{open.length}</div>
          </div>
          <div>
            <div className="label">At stake (tUSDC)</div>
            <div className="value">{fmtE6(atStake, 0)}</div>
          </div>
        </div>
      </header>
      {(counts.length > 0 || region) && (
        <nav className={styles.regions} aria-label="Region">
          <span className={styles.regionsLabel}>Found in</span>
          <button type="button" className={`${styles.regionChip} ${region === null ? styles.regionOn : ''}`} onClick={() => pick(null)}>
            All <span className={styles.regionCount}>{live.length}</span>
          </button>
          {counts.map(([code, n]) => (
            <button key={code} type="button" className={`${styles.regionChip} ${region === code ? styles.regionOn : ''}`} onClick={() => pick(region === code ? null : code)} title={regionName(code)}>
              {code} <span className={styles.regionCount}>{n}</span>
            </button>
          ))}
          {region && !counts.some(([c]) => c === region) && (
            <button type="button" className={`${styles.regionChip} ${styles.regionOn}`} onClick={() => pick(null)} title={regionName(region)}>
              {region} <span className={styles.regionCount}>0</span> ×
            </button>
          )}
        </nav>
      )}
      <div className={styles.scroll}>
        <div className={styles.table}>
          <div className={styles.cols} aria-hidden>
            <span>Status</span>
            <span className={`${styles.r} side-a`}>Side A</span>
            <span className={styles.r}>Score</span>
            <span className={styles.c}>Momentum</span>
            <span>Score</span>
            <span className="side-b">Side B</span>
            <span className={styles.c}>Price A / B</span>
            <span className={styles.r}>Left</span>
            <span className={styles.r}>Viewers</span>
            <span className={styles.r}>Trend</span>
          </div>
          {list.length === 0 ? (
            <div className="empty" style={{ margin: '24px 28px' }}>
              <div className="display">{status === 'open' ? (region ? `Nothing live in ${regionName(region)}` : 'Nothing live') : status === 'connecting' ? 'Connecting' : 'Engine offline'}</div>
              <div className="meta">
                {status === 'open' ? 'The engine discovers battles automatically.' : status === 'connecting' ? 'Waiting for the engine …' : 'Start the engine to see live battles.'}{' '}
                <Link href="/b/demo" className="accent">
                  Demo battle
                </Link>
              </div>
            </div>
          ) : (
            list.map((b) => <Row key={b.battleId} b={b} m={markets[b.battleId] ?? null} now={now} />)
          )}
          {settled.length > 0 && (
            <details className={styles.settled}>
              <summary className={styles.settledHead}>
                Settled · {settled.length} · winners paid, voids refunded at cost, gone after 2 min
              </summary>
              {settled.map((b) => (
                <Row key={b.battleId} b={b} m={markets[b.battleId] ?? null} now={now} />
              ))}
            </details>
          )}
          {list.length > 0 && (
            <div className={styles.foot}>
              {noMarket} more {noMarket === 1 ? 'battle' : 'battles'} without a market — the scanner rescans every 60 s
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
