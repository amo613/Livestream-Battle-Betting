'use client';
// Positionen: offene Positionen mit unrealisiertem P&L aus den Live-Preisen, Historie,
// realisiertes P&L je Battle und gesamt, abholbare Auszahlungen (Claim per Privy-Signatur).
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { PortfolioResponse } from '../../lib/api-types.ts';
import { fmtCents, fmtDateTime, fmtE6, fmtE6Signed, pnlClass } from '../../lib/fmt.ts';
import { useLive } from '../../lib/live-store.tsx';
import { solscanTx } from '../../lib/cluster.ts';
import { runTx, type ExecuteStep } from '../trade/execute.ts';
import { payoutState } from '../../lib/holdings.ts';
import { previewSell } from '../trade/quote.ts';
import { voidReasonText } from '../feed/settled.ts';
import styles from './portfolio.module.css';

const KIND_LABEL = { buy: 'Buy', sell: 'Sell', claim: 'Payout' } as const;

export function Portfolio({ initial, viewerAddress }: { initial: PortfolioResponse; viewerAddress: string | null }) {
  const { markets, battles } = useLive();
  const router = useRouter();
  const [claiming, setClaiming] = useState<Record<string, ExecuteStep | 'error'>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  // Bestand vom Server (Chain); nach einem Claim ersetzt die Antwort der Transaktion den Markt-Eintrag.
  const [positions, setPositions] = useState(initial.positions);
  useEffect(() => setPositions(initial.positions), [initial.positions]);

  // Frist für den automatischen Crank: bis dahin „awaiting payout“, danach der Claim-Button (alle 15 s neu bewertet)
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);
  const open = positions.filter((p) => p.marketStatus === 'open' || p.marketStatus === 'suspended');
  const awaiting = positions.filter((p) => payoutState(p, now) === 'awaiting');
  const claimable = positions.filter((p) => payoutState(p, now) === 'claimable');

  let unrealized = 0n;
  const openRows = open.map((p) => {
    const m = markets[p.battleId];
    const shares = BigInt(p.sharesE6);
    const cost = BigInt(p.costBasisE6);
    const value = m ? (previewSell(m, p.side, shares)?.payoutE6 ?? null) : null;
    const pnl = value == null ? null : value - cost;
    if (pnl != null) unrealized += pnl;
    return { p, m, shares, cost, value, pnl };
  });
  const totalRealized = BigInt(initial.totalRealizedE6);
  const liveCount = Object.values(battles).filter((b) => b.status === 'running').length;

  const claim = async (battleId: string) => {
    if (!viewerAddress) return;
    try {
      const { holdings } = await runTx({ kind: 'claim', address: viewerAddress, battleId }, (step) => setClaiming((c) => ({ ...c, [battleId]: step })));
      if (holdings) setPositions((ps) => [...ps.filter((p) => p.battleId !== battleId), ...holdings]);
      else router.refresh();
    } catch (err) {
      setClaiming((c) => ({ ...c, [battleId]: 'error' }));
      setErrors((e) => ({ ...e, [battleId]: err instanceof Error ? err.message : 'Failed' }));
      router.refresh(); // z. B. schon vom Keeper ausgezahlt: Chain-Stand neu laden
    }
  };

  const name = (battleId: string, side: 'A' | 'B') => {
    const b = battles[battleId];
    if (!b) return `Battle ${battleId.slice(-6)}`;
    const c = side === 'A' ? b.creatorA : b.creatorB;
    return `@${c.displayId}`;
  };
  const sideChip = (side: 'A' | 'B') => <span className={`${styles.sideChip} ${side === 'A' ? styles.sideChipA : styles.sideChipB}`}>{side}</span>;
  const tone = (v: bigint) => (v === 0n ? 'ghost' : pnlClass(v));

  return (
    <div className="stack" style={{ gap: 26 }}>
      <h1 className="display display-l">Your positions</h1>

      <div className="strip">
        <div>
          <div className="label">Unrealized</div>
          <div className={`value ${tone(unrealized)}`}>{fmtE6Signed(unrealized)}</div>
        </div>
        <div>
          <div className="label">Realized total</div>
          <div className={`value ${tone(totalRealized)}`}>{fmtE6Signed(totalRealized)}</div>
        </div>
        <div>
          <div className="label">Open positions</div>
          <div className={`value ${open.length === 0 ? 'ghost' : ''}`}>{open.length}</div>
        </div>
        <div>
          <div className="label">{awaiting.length > 0 && claimable.length === 0 ? 'Awaiting payout' : 'Claimable'}</div>
          <div className={`value ${claimable.length === 0 && awaiting.length === 0 ? 'ghost' : 'accent'}`}>{fmtE6([...claimable, ...awaiting].reduce((s, p) => s + BigInt(p.claimableE6 ?? '0'), 0n))}</div>
        </div>
      </div>

      {awaiting.length > 0 && (
        <section>
          <h2 className="display display-s" style={{ marginBottom: 14 }}>
            Awaiting payout
          </h2>
          <div className="meta" style={{ marginBottom: 10 }}>
            Paid out automatically within 2 minutes of the result. No action needed.
          </div>
          {awaiting.map((p) => (
            <div key={`${p.battleId}-${p.side}`} className={styles.line}>
              <span className="num muted">{name(p.battleId, p.side)}</span>
              {sideChip(p.side)}
              <span className={styles.rule} />
              <span className={`num ${styles.lineValue}`}>{fmtE6(p.claimableE6 ?? '0')} tUSDC</span>
              <span className="chip chip-dashed">{p.marketStatus === 'void' ? 'refund' : 'won'} · paying out</span>
            </div>
          ))}
        </section>
      )}

      {openRows.length === 0 ? (
        <div className="empty">
          <div className="display">All clear</div>
          <div className="meta">
            No open positions. {liveCount} {liveCount === 1 ? 'battle is' : 'battles are'} live right now.
          </div>
          <Link href="/" className="btn btn-outline">
            To the feed
          </Link>
        </div>
      ) : (
        <section>
          <h2 className="display display-s" style={{ marginBottom: 14 }}>
            Open positions
          </h2>
          <div className="scroll-x">
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Battle</th>
                  <th>Side</th>
                  <th className="r">Shares</th>
                  <th className="r">Cost</th>
                  <th className="r">Price</th>
                  <th className="r">Value</th>
                  <th className="r">P&amp;L</th>
                </tr>
              </thead>
              <tbody>
                {openRows.map(({ p, m, shares, cost, value, pnl }) => (
                  <tr key={`${p.battleId}-${p.side}`}>
                    <td>
                      <Link href={`/b/${p.battleId}`} className={styles.link}>
                        {name(p.battleId, p.side)}
                      </Link>
                    </td>
                    <td>{sideChip(p.side)}</td>
                    <td className="r">{fmtE6(shares)}</td>
                    <td className="r">{fmtE6(cost)}</td>
                    <td className="r">{m ? fmtCents(p.side === 'A' ? m.priceABps : 10_000 - m.priceABps) : '–'}</td>
                    <td className="r">{value == null ? '–' : fmtE6(value)}</td>
                    <td className={`r ${pnl == null ? 'faint' : pnlClass(pnl)}`}>{pnl == null ? '–' : fmtE6Signed(pnl)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {claimable.length > 0 && (
        <section>
          <h2 className="display display-s" style={{ marginBottom: 14 }}>
            Claimable payouts
          </h2>
          <div className="meta" style={{ marginBottom: 10 }}>
            The automatic payout did not land yet. Claim it yourself, it costs only the network fee.
          </div>
          {claimable.map((p) => (
            <div key={`${p.battleId}-${p.side}`} className={styles.line}>
              <span className="num muted">{name(p.battleId, p.side)}</span>
              {sideChip(p.side)}
              <span className={styles.rule} />
              <span className={`num ${styles.lineValue} accent`}>{fmtE6(p.claimableE6 ?? '0')} tUSDC</span>
              <button type="button" className="btn btn-outline" onClick={() => claim(p.battleId)} disabled={!!claiming[p.battleId] && claiming[p.battleId] !== 'error'}>
                {claiming[p.battleId] === 'done' ? 'Paid out' : claiming[p.battleId] && claiming[p.battleId] !== 'error' ? 'Working …' : 'Claim'}
              </button>
              {errors[p.battleId] && <div className="neg" style={{ fontSize: 11, flexBasis: '100%' }}>{errors[p.battleId]}</div>}
            </div>
          ))}
        </section>
      )}

      <section>
        <h2 className="display display-s" style={{ marginBottom: 14 }}>
          Realized per battle
        </h2>
        {initial.realized.length === 0 ? (
          <div className="meta">Nothing realized yet.</div>
        ) : (
          initial.realized.map((r) => {
            const v = BigInt(r.pnlE6);
            return (
              <div key={r.battleId} className={styles.line}>
                <Link href={`/b/${r.battleId}`} className="num muted">
                  {name(r.battleId, 'A')}
                </Link>
                {r.outcome === 'void' && <span className="chip chip-dashed">refunded · {voidReasonText(r.voidReason)}</span>}
                {r.outcome === 'profit' && viewerAddress && (
                  <Link href={`/share/${r.battleId}/${viewerAddress}`} className="chip chip-accent" title="Share your win">
                    share
                  </Link>
                )}
                <span className={styles.rule} />
                <span className={`num ${styles.lineValue} ${r.outcome === 'void' ? 'muted' : pnlClass(v)}`}>{r.outcome === 'void' ? 'refunded' : fmtE6Signed(v)}</span>
              </div>
            );
          })
        )}
      </section>

      <section>
        <h2 className="display display-s" style={{ marginBottom: 14 }}>
          History
        </h2>
        {initial.trades.length === 0 ? (
          <div className="meta">No trades yet.</div>
        ) : (
          <div className="scroll-x">
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Battle</th>
                  <th>Type</th>
                  <th className="r">Shares</th>
                  <th className="r">Price</th>
                  <th className="r">tUSDC</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {initial.trades.map((t) => (
                  <tr key={t.signature}>
                    <td className="muted">{fmtDateTime(t.t)}</td>
                    <td>
                      <Link href={`/b/${t.battleId}`} className={styles.link}>
                        {name(t.battleId, t.side)} · {t.side}
                      </Link>
                    </td>
                    <td className={t.side === 'A' ? 'side-a' : 'side-b'}>{KIND_LABEL[t.kind]}</td>
                    <td className="r">{fmtE6(t.sharesE6)}</td>
                    <td className="r muted">{fmtCents(t.priceBps)}</td>
                    <td className="r" style={{ fontWeight: 600 }}>
                      {fmtE6(t.collateralE6)}
                    </td>
                    <td className="r">
                      <a href={solscanTx(t.signature)} target="_blank" rel="noreferrer" className="faint">
                        Solscan ↗
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
