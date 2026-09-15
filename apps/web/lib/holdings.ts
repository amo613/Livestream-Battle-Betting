// Bestand eines Nutzers je Markt, abgeleitet aus dem Position-Konto on-chain. Reine Funktionen,
// laufen auf Server (lib/positions.ts) und Client (Ticket, Portfolio). Kein Bestand wird im Browser
// aus eigenen Trades gerechnet: die Chain ist die einzige Wahrheit (Befund 04.09.2026: „Alles
// verkaufen“ ließ 2,60 Anteile liegen, weil die Vorschau-Menge statt der echten verkauft wurde).
import { MARKET_STATUS } from '@cbm/domain/program/constants';
import type { PortfolioPosition } from './api-types.ts';

const STATUS: Record<number, PortfolioPosition['marketStatus']> = {
  [MARKET_STATUS.OPEN]: 'open',
  [MARKET_STATUS.SUSPENDED]: 'suspended',
  [MARKET_STATUS.RESOLVED]: 'resolved',
  [MARKET_STATUS.VOID]: 'void',
};
const WIN: Record<number, 'A' | 'B' | null> = { 0: null, 1: 'A', 2: 'B' };

export interface ChainPosition {
  sharesA: bigint;
  sharesB: bigint;
  costBasisA: bigint;
  costBasisB: bigint;
}
export interface ChainMarketStatus {
  battleId: string;
  status: number;
  winner: number;
  finalizedMs?: number | null;
}

/** Der Keeper cranked Auszahlungen direkt nach der Auflösung und im 2-Minuten-Nachlauf; so lange gilt „awaiting“. */
export const AUTO_PAYOUT_GRACE_MS = 120_000;

/** Abholbare Position: erst „awaiting“ (Crank kommt), nach der Frist „claimable“ (selbst abholen); sonst null. */
export const payoutState = (p: Pick<PortfolioPosition, 'claimableE6' | 'claimed' | 'finalizedMs'>, now: number): 'awaiting' | 'claimable' | null => {
  if (p.claimed || p.claimableE6 == null || BigInt(p.claimableE6) <= 0n) return null;
  return p.finalizedMs != null && now - p.finalizedMs < AUTO_PAYOUT_GRACE_MS ? 'awaiting' : 'claimable';
};

/**
 * Eine Zeile je Seite mit Anteilen oder (bei Void) mit Einstand. Einstand und Refund gehören je Seite
 * zur Seite, genau wie im Programm (cost_basis_a / cost_basis_b).
 */
export const positionRows = (p: ChainPosition, m: ChainMarketStatus): PortfolioPosition[] => {
  const winner = WIN[m.winner] ?? null;
  const rows: PortfolioPosition[] = [];
  for (const side of ['A', 'B'] as const) {
    const shares = side === 'A' ? p.sharesA : p.sharesB;
    const cost = side === 'A' ? p.costBasisA : p.costBasisB;
    if (shares === 0n && !(m.status === 3 && cost > 0n)) continue;
    const claimable = m.status === 2 ? (winner === side ? shares : 0n) : m.status === 3 ? cost : null;
    rows.push({
      battleId: m.battleId,
      side,
      sharesE6: shares.toString(),
      costBasisE6: cost.toString(),
      claimableE6: claimable === null ? null : claimable.toString(),
      claimed: false,
      marketStatus: STATUS[m.status] ?? 'open',
      winner,
      finalizedMs: m.finalizedMs ?? null,
    });
  }
  return rows;
};

export interface Held {
  side: 'A' | 'B';
  sharesE6: bigint;
  costE6: bigint;
}

/** Was im Ticket verkauft werden kann: jede Seite mit Anteilen in einem offenen Markt (ein Markt, ein Nutzer). */
export const heldSidesOf = (rows: PortfolioPosition[]): Held[] =>
  rows
    .filter((x) => (x.marketStatus === 'open' || x.marketStatus === 'suspended') && BigInt(x.sharesE6) > 0n)
    .map((r) => ({ side: r.side, sharesE6: BigInt(r.sharesE6), costE6: BigInt(r.costBasisE6) }));

export interface ClosedPosition {
  side: 'A' | 'B';
  sharesE6: bigint;
  costE6: bigint;
  payoutE6: bigint;
  t: number;
}

/** In dieser Sitzung verkaufte Seiten (Ticket zeigt sie weiter, mit „Sold“); ein Verkauf ohne bekannten Einstand wird ausgelassen. */
export const closedFromTrades = (trades: { side: 'A' | 'B'; kind: 'buy' | 'sell'; sharesE6: bigint; collateralE6: bigint; costE6?: bigint; t: number }[]): ClosedPosition[] =>
  trades.filter((t) => t.kind === 'sell' && t.costE6 != null).map((t) => ({ side: t.side, sharesE6: t.sharesE6, costE6: t.costE6!, payoutE6: t.collateralE6, t: t.t }));

/** Ausgang einer realisierten Zeile (PLAN §15.2): das ist die Rendite über alle Seiten, nicht „hatte die Gewinnerseite“.
 *  Void ist eine Erstattung, weder Gewinn noch Verlust. */
export const realizedOutcome = (status: string | undefined, pnl: bigint): 'profit' | 'loss' | 'void' => (status === 'void' ? 'void' : pnl > 0n ? 'profit' : 'loss');
