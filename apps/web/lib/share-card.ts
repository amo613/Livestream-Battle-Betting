// Gewinn-Karte (PLAN §15.3): reine Abbildung aus Battle, Trades der Wallet und Modellpreis-Verlauf. Nur für aufgelöste
// Märkte, auf denen die Wallet netto gewonnen hat (Auszahlung + Verkäufe > Käufe); sonst null (keine Verlierer-Karten).
// Ein Gewinn durch Verkauf vor dem Ende zählt auch, dann ist die gehandelte Seite nicht zwingend der Battle-Sieger.
import { condense } from '@cbm/domain/rules/series';
import { battleWithCreators, ticksOf, tradesOfWalletOnMarket } from '@cbm/db/queries/web';

export interface ShareCreator {
  displayId: string;
  nickname: string;
  avatar: string | null;
}

export interface ShareCard {
  battleId: string;
  settledMs: number;
  creatorA: ShareCreator;
  creatorB: ShareCreator;
  scoreA: number;
  scoreB: number;
  winner: 'A' | 'B';
  /** gehandelte Seite: der Sieger, wenn ausgezahlt wurde, sonst die Seite mit dem größten Verkaufsgewinn */
  side: 'A' | 'B';
  /** Einsatz = Σ Käufe (brutto, inkl. Gebühr); Verkäufe zählen in den Gewinn, nicht in den Einsatz (sonst wäre er ≤ 0 möglich) */
  investedE6: bigint;
  payoutE6: bigint;
  soldE6: bigint;
  pnlE6: bigint;
  /** Gewinn relativ zum Einsatz in bps */
  pnlBps: number;
  entryPriceBps: number;
  /** Ø Verkaufspreis auf der gehandelten Seite, null ohne Verkauf */
  exitPriceBps: number | null;
  sharesE6: bigint;
  /** Wahrscheinlichkeit der Gewinnerseite über das Battle, x 0..1, p in bps; höchstens 60 Punkte */
  series: { x: number; p: number }[];
  /** x des ersten Kaufs, null wenn außerhalb des Verlaufs */
  entryX: number | null;
  /** x des letzten Verkaufs, null ohne Verkauf oder außerhalb des Verlaufs */
  exitX: number | null;
}

export interface ShareTrade {
  side: 'A' | 'B';
  kind: 'buy' | 'sell' | 'claim';
  sharesE6: bigint;
  collateralE6: bigint;
  t: number;
}

export interface ShareBattle {
  battleId: string;
  status: string;
  winner: 'A' | 'B' | null;
  finalScoreA: number;
  finalScoreB: number;
  endMs: number | null;
  creatorA: ShareCreator;
  creatorB: ShareCreator;
}

export { SERIES_POINTS, condense } from '@cbm/domain/rules/series';

/** series: Wahrscheinlichkeit der Seite A in bps über das Battle. Neue Märkte: Pool-Preis beim Abschluss verdichtet (`markets.series`,
 *  das, wozu gehandelt wurde); ältere Märkte: Modellwahrscheinlichkeit aus `ticks` (Fallback bis zur Retention). */
export const shareCardData = (battle: ShareBattle, trades: ShareTrade[], series: { t: number; p: number }[]): ShareCard | null => {
  if (battle.status !== 'resolved' || !battle.winner) return null;
  const sum = (f: (t: ShareTrade) => boolean, pick: (t: ShareTrade) => bigint) => trades.filter(f).reduce((s, t) => s + pick(t), 0n);
  const bought = sum((t) => t.kind === 'buy', (t) => t.collateralE6);
  const soldE6 = sum((t) => t.kind === 'sell', (t) => t.collateralE6);
  const payoutE6 = sum((t) => t.kind === 'claim', (t) => t.collateralE6);
  const pnlE6 = payoutE6 + soldE6 - bought;
  if (pnlE6 <= 0n) return null;
  const boughtOn = (s: 'A' | 'B') => sum((t) => t.kind === 'buy' && t.side === s, (t) => t.collateralE6);
  const netOn = (s: 'A' | 'B') => sum((t) => t.kind === 'sell' && t.side === s, (t) => t.collateralE6) - boughtOn(s);
  // ohne Auszahlung kam der Gewinn aus Verkäufen: die Seite mit dem größeren Verkaufsgewinn ist die Karte
  const side: 'A' | 'B' = payoutE6 > 0n ? battle.winner : netOn('B') > netOn('A') ? 'B' : 'A';
  const boughtSide = boughtOn(side);
  const sharesSide = sum((t) => t.kind === 'buy' && t.side === side, (t) => t.sharesE6);
  if (sharesSide <= 0n) return null;
  const investedE6 = bought;
  const entryPriceBps = Number((boughtSide * 10_000n) / sharesSide);
  const soldSide = sum((t) => t.kind === 'sell' && t.side === side, (t) => t.collateralE6);
  const soldShares = sum((t) => t.kind === 'sell' && t.side === side, (t) => t.sharesE6);
  const exitPriceBps = soldShares > 0n ? Number((soldSide * 10_000n) / soldShares) : null;
  const t0 = series[0]?.t ?? null;
  const t1 = series[series.length - 1]?.t ?? null;
  const span = t0 != null && t1 != null && t1 > t0 ? t1 - t0 : null;
  const points = condense(series).map((k) => ({ x: span ? (k.t - t0!) / span : 0, p: side === 'A' ? k.p : 10_000 - k.p }));
  const xOf = (t: number | null) => (span && t != null && t >= t0! && t <= t1! ? (t - t0!) / span : null);
  const entryX = xOf(trades.find((t) => t.kind === 'buy' && t.side === side)?.t ?? null);
  const exitX = xOf(trades.filter((t) => t.kind === 'sell' && t.side === side).at(-1)?.t ?? null);
  return {
    battleId: battle.battleId,
    settledMs: battle.endMs ?? (trades[trades.length - 1]?.t ?? Date.now()),
    creatorA: battle.creatorA,
    creatorB: battle.creatorB,
    scoreA: battle.finalScoreA,
    scoreB: battle.finalScoreB,
    winner: battle.winner,
    side,
    investedE6,
    payoutE6,
    soldE6,
    pnlE6,
    pnlBps: investedE6 > 0n ? Number((pnlE6 * 10_000n) / investedE6) : 0,
    entryPriceBps,
    exitPriceBps,
    sharesE6: sharesSide,
    series: points,
    entryX,
    exitX,
  };
};

const creatorOf = (c: { displayId: string; nickname: string; avatar: string | null } | null, fallbackId: string | null): ShareCreator =>
  c ? { displayId: c.displayId, nickname: c.nickname || c.displayId, avatar: c.avatar } : { displayId: fallbackId ?? 'unknown', nickname: fallbackId ?? 'unknown', avatar: null };

/** Karte aus DB-Zeilen; null, wenn Battle oder Markt fehlen, der Markt nicht aufgelöst ist oder die Wallet nicht gewonnen hat. */
export const readShareCard = async (battleId: string, wallet: string): Promise<ShareCard | null> => {
  const row = await battleWithCreators(battleId);
  if (!row?.market) return null;
  // Kurve: seit 14.09.2026 beim Abschluss verdichtet am Markt gespeichert (Pool-Preis, überlebt die Tick-Retention);
  // ältere Märkte ohne `series` aus den Ticks (Modellwahrscheinlichkeit), bis die Retention sie räumt
  const stored = row.market.series as { t: number; p: number }[] | null;
  const [trades, series] = await Promise.all([tradesOfWalletOnMarket(wallet, row.market.pubkey), stored ? Promise.resolve(stored) : ticksOf(battleId).then((ts) => ts.map((k) => ({ t: k.t, p: k.pModel })))]);
  if (!trades.length) return null;
  return shareCardData(
    {
      battleId,
      status: row.market.status,
      winner: (row.market.winner as 'A' | 'B' | null) ?? null,
      finalScoreA: row.battle.finalScoreA,
      finalScoreB: row.battle.finalScoreB,
      endMs: row.battle.endMs,
      creatorA: creatorOf(row.creatorA, row.battle.creatorA),
      creatorB: creatorOf(row.creatorB, row.battle.creatorB),
    },
    trades.map((t) => ({ side: t.side as 'A' | 'B', kind: t.kind as ShareTrade['kind'], sharesE6: t.shares, collateralE6: t.collateral, t: t.t })),
    series,
  );
};
