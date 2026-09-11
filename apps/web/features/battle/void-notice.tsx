// Erstattungs-Hinweis auf der Battle-Seite (PLAN §15.2): Grund, ein Satz Erklärung, und was mit dem eigenen Einsatz
// passiert ist (Chain-Bestand: Void-Position = Kostenbasis; nach dem Crank leer = schon erstattet).
import Link from 'next/link';
import type { BattleSummary } from '@cbm/domain/types';
import type { PortfolioPosition } from '../../lib/api-types.ts';
import { fmtE6 } from '../../lib/fmt.ts';
import { payoutState } from '../../lib/holdings.ts';
import { REFUND_NOTE, VOID_EXPLANATION, voidExplanation, voidReasonText } from '../feed/settled.ts';

/** Nach der Auflösung: Gewinner bekommen den Link zur Gewinn-Karte (PLAN §15.3). `canShare` kommt vom Server aus den
 *  Trades (bleibt wahr, nachdem der Crank die Position ausgezahlt und geschlossen hat); Chain-Bestand ist der schnelle Weg davor. */
export function WinShare({ battle, holdings, viewerAddress, canShare }: { battle: BattleSummary; holdings: PortfolioPosition[]; viewerAddress: string | null; canShare: boolean }) {
  if (battle.status !== 'resolved' || !battle.winner || !viewerAddress) return null;
  const won = canShare || holdings.some((h) => h.battleId === battle.battleId && h.side === battle.winner && (BigInt(h.claimableE6 ?? '0') > 0n || h.claimed));
  if (!won) return null;
  return (
    <div className="meta" style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
      <span className="accent">You picked the winner.</span>
      <Link href={`/share/${battle.battleId}/${viewerAddress}`} className="btn btn-accent">
        Share your win
      </Link>
    </div>
  );
}

export function VoidNotice({ battle, holdings, viewerAddress }: { battle: BattleSummary; holdings: PortfolioPosition[]; viewerAddress: string | null }) {
  if (battle.status !== 'void') return null;
  const mine = holdings.filter((h) => h.battleId === battle.battleId && h.marketStatus === 'void');
  const now = Date.now();
  const open = mine.filter((h) => payoutState(h, now) !== null);
  const pending = open.reduce((s, h) => s + BigInt(h.claimableE6 ?? '0'), 0n);
  // nach der Auszahlungsfrist hat der Crank nicht geliefert (z. B. Wallet ohne tUSDC-Konto): selbst abholen
  const manual = open.some((h) => payoutState(h, now) === 'claimable');
  return (
    <section className="panel" aria-label="Market refunded" style={{ borderLeft: '2px solid var(--count-warn)' }}>
      <div className="label" style={{ marginBottom: 6 }}>
        Market refunded · {voidReasonText(battle.voidReason)}
      </div>
      <div style={{ marginBottom: 6 }}>{voidExplanation(battle.voidReason)}</div>
      <div className="meta">{REFUND_NOTE}</div>
      {viewerAddress && (
        <div className="meta" style={{ marginTop: 8 }}>
          {pending > 0n && manual ? (
            <span className="accent">
              Your stake of {fmtE6(pending)} tUSDC was not paid out automatically. Claim it on <Link href="/me">/me</Link>.
            </span>
          ) : pending > 0n ? (
            <span className="accent">Your stake of {fmtE6(pending)} tUSDC is being sent back to your wallet, usually within 2 minutes. No action needed.</span>
          ) : mine.length > 0 ? (
            <span className="accent">Your stake is back in your wallet.</span>
          ) : (
            'You had no position in this market.'
          )}
        </div>
      )}
      <details style={{ marginTop: 10 }}>
        <summary className="meta" style={{ cursor: 'pointer' }}>
          Why do markets get refunded?
        </summary>
        <ul className="meta" style={{ marginTop: 6, paddingLeft: 18, display: 'grid', gap: 4 }}>
          {Object.entries(VOID_EXPLANATION).map(([k, v]) => (
            <li key={k}>
              <strong>{voidReasonText(k)}</strong>: {v}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
