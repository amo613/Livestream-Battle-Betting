'use client';
// Trade-Ticket (Regel 12): zwei Preis-Buttons, Vorgabebeträge, Auszahlung, ein Bestätigen.
// Eigene Position je Seite mit Ein-Tap-Verkauf. Bestand kommt von der Chain (lib/holdings.ts).
// Desktop: rechts angedockt. Schmal: unter dem Inhalt.
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import type { BattleSummary, MarketState } from '@cbm/domain/types';
import { SUSPEND_TAU_S } from '@cbm/domain/pricing/cpmm';
import { Num } from '../../components/num.tsx';
import { fmtCents, fmtE6, fmtE6Signed, parseE6, pnlClass } from '../../lib/fmt.ts';
import { signInHref } from '../account/redirect.ts';
import type { PortfolioPosition } from '../../lib/api-types.ts';
import { closedFromTrades, heldSidesOf } from '../../lib/holdings.ts';
import { QuoteChangedError, runTx, type ExecuteStep } from './execute.ts';
import { minOut, previewBuy, previewSell } from './quote.ts';
import { REFUND_NOTE, voidReasonText } from '../feed/settled.ts';
import styles from './ticket.module.css';

export interface OwnTrade {
  t: number;
  side: 'A' | 'B';
  kind: 'buy' | 'sell';
  sharesE6: bigint;
  collateralE6: bigint;
  /** null = optimistisch, noch nicht bestätigt */
  signature: string | null;
  /** Einstand der verkauften Anteile (nur bei sell): das Ticket zeigt die Position danach als „Sold“ weiter */
  costE6?: bigint;
}

const PRESETS = [10n, 25n, 50n, 100n].map((n) => n * 1_000_000n);
const TOLERANCE_BPS = 200n; // 2 % Slippage-Toleranz gegen den nächsten Tick

/** requote: die Chain-Quote lag unter der Vorschau minus Toleranz; der Nutzer bestätigt den neuen Wert. */
type Phase = { step: 'idle' } | { step: ExecuteStep } | { step: 'error'; message: string } | { step: 'requote'; kind: 'buy' | 'sell'; side: 'A' | 'B'; outE6: bigint };

const STEP_LABEL: Record<ExecuteStep, string> = { building: 'Building …', signing: 'Signing …', sending: 'Sending …', done: 'Confirmed' };

export function Ticket({
  battle,
  market,
  tauS,
  viewerAddress,
  holdings,
  trades,
  onHoldings,
  onTrade,
}: {
  battle: BattleSummary;
  market: MarketState | null;
  tauS: number;
  viewerAddress: string | null;
  /** Chain-Bestand in diesem Markt (lib/holdings.ts); die einzige Quelle für „Your position“ und den Verkauf. */
  holdings: PortfolioPosition[];
  /** Trades dieser Sitzung (Marker im Chart; Verkäufe bleiben als „Sold“ im Ticket sichtbar) */
  trades: OwnTrade[];
  onHoldings: (rows: PortfolioPosition[]) => void;
  /** Nur für Marker im Chart und das Ereignis-Log, nie für den Bestand. */
  onTrade: (t: OwnTrade) => void;
}) {
  const [side, setSide] = useState<'A' | 'B'>('A');
  const [amountText, setAmountText] = useState('25');
  const [phase, setPhase] = useState<Phase>({ step: 'idle' });

  const amountE6 = parseE6(amountText);
  const preview = useMemo(() => (market && amountE6 ? previewBuy(market, side, amountE6) : null), [market, side, amountE6]);
  // Jede gehaltene Seite einzeln: eigener Einstand, eigener Wert, eigener Verkauf (wie im Programm).
  const heldSides = useMemo(() => heldSidesOf(holdings), [holdings]);
  const closed = useMemo(() => closedFromTrades(trades), [trades]);
  const sellPreviews = useMemo(
    () => new Map(heldSides.map((h) => [h.side, market ? previewSell(market, h.side, h.sharesE6) : null] as const)),
    [market, heldSides],
  );

  const tradable = !!market && market.status === 'open' && battle.status === 'running' && tauS > SUSPEND_TAU_S;
  const busy = phase.step === 'building' || phase.step === 'signing' || phase.step === 'sending';
  const pA = market?.priceABps ?? 5000;
  const nameA = battle.creatorA.nickname || battle.creatorA.displayId;
  const nameB = battle.creatorB.nickname || battle.creatorB.displayId;
  const nameOf = (s: 'A' | 'B') => (s === 'A' ? nameA : nameB);

  useEffect(() => {
    if (phase.step === 'done') {
      const t = setTimeout(() => setPhase({ step: 'idle' }), 2000);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [phase.step]);

  const fail = (err: unknown, kind: 'buy' | 'sell', side: 'A' | 'B') => {
    if (err instanceof QuoteChangedError) setPhase({ step: 'requote', kind, side, outE6: err.outE6 });
    else setPhase({ step: 'error', message: err instanceof Error ? err.message : 'Failed' });
  };

  /** expectedE6: Vorschau oder (nach requote) die bestätigte Chain-Quote; minOut = davon minus Toleranz. */
  const buy = async (expectedE6?: bigint) => {
    if (!market || !amountE6 || !preview || !viewerAddress) return;
    const t = Date.now();
    const expected = expectedE6 ?? preview.sharesE6;
    try {
      const { signature, holdings: next, trade } = await runTx(
        {
          kind: 'buy',
          address: viewerAddress,
          battleId: battle.battleId,
          side,
          amountE6: amountE6.toString(),
          minOutE6: minOut(expected, TOLERANCE_BPS).toString(),
        },
        (step) => setPhase({ step }),
      );
      if (next) onHoldings(next);
      // bestätigte Zahlen aus den Events, sonst die Vorschau (innerhalb der Toleranz)
      onTrade({ t, side, kind: 'buy', sharesE6: trade ? BigInt(trade.sharesE6) : expected, collateralE6: trade ? BigInt(trade.collateralE6) : amountE6, signature });
    } catch (err) {
      fail(err, 'buy', side);
    }
  };

  /** Verkauft den ganzen Chain-Bestand EINER Seite. */
  const sell = async (sellSide: 'A' | 'B', expectedE6?: bigint) => {
    const held = heldSides.find((h) => h.side === sellSide);
    const preview = sellPreviews.get(sellSide);
    if (!market || !held || !preview || !viewerAddress) return;
    const t = Date.now();
    const expected = expectedE6 ?? preview.payoutE6;
    try {
      const { signature, holdings: next, trade } = await runTx(
        {
          kind: 'sell',
          address: viewerAddress,
          battleId: battle.battleId,
          side: sellSide,
          sharesE6: held.sharesE6.toString(),
          minOutE6: minOut(expected, TOLERANCE_BPS).toString(),
        },
        (step) => setPhase({ step }),
      );
      if (next) onHoldings(next);
      onTrade({ t, side: sellSide, kind: 'sell', sharesE6: held.sharesE6, collateralE6: trade ? BigInt(trade.collateralE6) : expected, signature, costE6: held.costE6 });
    } catch (err) {
      fail(err, 'sell', sellSide);
    }
  };

  const cta = busy
    ? STEP_LABEL[phase.step as ExecuteStep]
    : !market
      ? 'No market'
      : battle.status === 'void'
        ? 'Refunded'
        : !tradable
          ? 'Trading paused'
        : preview && !preview.ok
          ? preview.reason === 'trade_too_large'
            ? 'Too large for the pool'
            : 'House limit reached'
          : `Buy ${nameOf(side)} · ${amountE6 ? fmtE6(amountE6, 0) : '0'}`;

  return (
    <div className={styles.ticket}>
      <div className={styles.head}>
        <div className={`display ${styles.title}`}>Get in</div>
        <div className="meta">Two taps · no popup</div>
      </div>

      <div className={styles.sides}>
        <button type="button" className={`${styles.sideBtn} ${styles.sideA} ${side === 'A' ? styles.sel : ''}`} onClick={() => setSide('A')} disabled={!market}>
          <span className={styles.sideName}>Side A · {nameA}</span>
          <Num value={pA} format={fmtCents} className={`display ${styles.sidePrice}`} minCh={3} />
        </button>
        <button type="button" className={`${styles.sideBtn} ${styles.sideB} ${side === 'B' ? styles.sel : ''}`} onClick={() => setSide('B')} disabled={!market}>
          <span className={styles.sideName}>Side B · {nameB}</span>
          <Num value={10_000 - pA} format={fmtCents} className={`display ${styles.sidePrice}`} minCh={3} />
        </button>
      </div>

      <div className={styles.block}>
        <div className="label" style={{ marginBottom: 9 }}>
          Stake (tUSDC)
        </div>
        <div className={styles.presets}>
          {PRESETS.map((p) => (
            <button key={String(p)} type="button" className={`${styles.preset} ${amountE6 === p ? styles.presetSel : ''}`} onClick={() => setAmountText(fmtE6(p, 0))}>
              {fmtE6(p, 0)}
            </button>
          ))}
          <input className={`input ${styles.amount}`} inputMode="decimal" value={amountText} onChange={(e) => setAmountText(e.target.value)} aria-label="Stake in tUSDC" />
        </div>
      </div>

      <div className={`${styles.block} ${styles.quote}`}>
        <div className={styles.line}>
          <span className={styles.k}>Shares</span>
          <span className={`num ${styles.v}`}>{preview ? fmtE6(preview.sharesE6, 2) : '–'}</span>
        </div>
        <div className={styles.line}>
          <span className={styles.k}>Avg price</span>
          <span className={`num ${styles.v}`}>{preview && preview.avgPriceBps > 0 ? fmtCents(preview.avgPriceBps) : '–'}</span>
        </div>
        <div className={styles.line}>
          <span className={styles.k}>
            Fee <span className="ghost">1 % + ramp</span>
          </span>
          <span className={`num ${styles.v}`}>{market ? `${(market.feeBps / 100).toFixed(2)} %` : '–'}</span>
        </div>
        <div className={`${styles.line} ${styles.payoutLine}`}>
          <span className={`condensed ${styles.payoutLabel}`}>If win</span>
          <span className={`num ${styles.payout}`}>{preview ? `${fmtE6(preview.payoutE6)} tUSDC` : '–'}</span>
        </div>
      </div>

      <div className={styles.block}>
        {!viewerAddress ? (
          <Link href={signInHref(`/b/${battle.battleId}`)} className={`btn btn-accent ${styles.cta}`}>
            Sign in to trade
          </Link>
        ) : (
          <button type="button" className={`btn btn-accent ${styles.cta}`} onClick={() => buy()} disabled={!tradable || busy || !preview || !preview.ok || !amountE6}>
            {cta}
          </button>
        )}
        <div className={styles.hint}>
          {battle.status === 'void'
            ? `This market was refunded (${voidReasonText(battle.voidReason)}). ${REFUND_NOTE}`
            : market
              ? `Priced with the latest signed oracle tick (now #${market.tickId}, every 2 s) and the live pool when your trade is sent. If that ends up more than ${Number(TOLERANCE_BPS) / 100} % worse than this preview, you confirm the new price first.`
              : 'Markets open automatically once a 1v1 battle is running with enough time left.'}
        </div>
        <div className={styles.status} aria-live="polite">
          {phase.step === 'error' && <span className="neg">{phase.message}</span>}
          {phase.step === 'done' && <span className="accent">Confirmed.</span>}
          {phase.step === 'requote' && (
            <span className={styles.requote}>
              <span className="neg">Price moved: now {phase.kind === 'buy' ? `${fmtE6(phase.outE6, 2)} shares` : `${fmtE6(phase.outE6)} tUSDC`}.</span>
              <span className="row">
                <button type="button" className="btn btn-outline" style={{ height: 30, fontSize: 12 }} onClick={() => (phase.kind === 'buy' ? buy(phase.outE6) : sell(phase.side, phase.outE6))}>
                  Confirm
                </button>
                <button type="button" className="btn btn-ghost" style={{ height: 30, fontSize: 12 }} onClick={() => setPhase({ step: 'idle' })}>
                  Cancel
                </button>
              </span>
            </span>
          )}
          {busy && (
            <span className="muted">
              {(['building', 'signing', 'sending'] as const).map((s, i) => (
                <span key={s} className={phase.step === s ? styles.stepOn : styles.step}>
                  {i > 0 ? ' → ' : ''}
                  {s === 'building' ? 'build' : s === 'signing' ? 'sign' : 'send'}
                </span>
              ))}
            </span>
          )}
        </div>
      </div>

      <div className={styles.position}>
        <div className="label" style={{ marginBottom: 10 }}>
          Your position
        </div>
        {heldSides.length + closed.length > 0 ? (
          heldSides.map((h) => {
            const sp = sellPreviews.get(h.side) ?? null;
            const pnl = sp ? sp.payoutE6 - h.costE6 : null;
            return (
              <div key={h.side} className={styles.pos}>
                <div className={styles.line}>
                  <span className={`${styles.posName} ${h.side === 'A' ? 'side-a' : 'side-b'}`}>
                    <span className="num">{fmtE6(h.sharesE6, 2)}</span> × {nameOf(h.side)}
                  </span>
                  <span className={`num ${styles.k}`}>cost {fmtE6(h.costE6)}</span>
                </div>
                <div className={styles.line}>
                  <span className={`num ${styles.v}`}>now {sp ? fmtE6(sp.payoutE6) : '–'}</span>
                  {pnl != null && <span className={`num ${pnlClass(pnl)}`}>{fmtE6Signed(pnl)}</span>}
                </div>
                <button type="button" className={`btn btn-outline ${styles.sellBtn}`} onClick={() => sell(h.side)} disabled={!tradable || busy || !sp || !sp.ok || !viewerAddress}>
                  {sp && !sp.ok ? 'House limit · sell later' : `Sell ${nameOf(h.side)} · ${sp ? fmtE6(sp.payoutE6) : '–'}`}
                </button>
              </div>
            );
          })
        ) : (
          <div className={`condensed ${styles.posEmpty}`}>Nothing yet</div>
        )}
        {closed.map((c) => {
          const pnl = c.payoutE6 - c.costE6;
          return (
            <div key={`${c.side}-${c.t}`} className={`${styles.pos} ${styles.posClosed}`}>
              <div className={styles.line}>
                <span className={`${styles.posName} ${c.side === 'A' ? 'side-a' : 'side-b'}`}>
                  <span className="num">{fmtE6(c.sharesE6, 2)}</span> × {nameOf(c.side)}
                </span>
                <span className={`num ${styles.k}`}>cost {fmtE6(c.costE6)}</span>
              </div>
              <div className={styles.line}>
                <span className={`num ${styles.v}`}>
                  sold {fmtE6(c.payoutE6)} <span className={`chip ${c.side === 'A' ? 'chip-a' : 'chip-b'} ${styles.soldChip}`}>Sold</span>
                </span>
                <span className={`num ${pnlClass(pnl)}`}>{fmtE6Signed(pnl)}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
