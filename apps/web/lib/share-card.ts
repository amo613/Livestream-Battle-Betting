// Gewinn-Karte (PLAN §15.3): reine Abbildung aus Battle, Trades der Wallet und Modellpreis-Verlauf. Nur für aufgelöste
// Märkte, auf denen die Wallet netto gewonnen hat; sonst null (keine Verlierer-Karten).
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
  /** Seite, mit der die Wallet gewonnen hat (= winner) */
  side: 'A' | 'B';
  /** Einsatz = Σ Käufe (brutto, inkl. Gebühr); Verkäufe zählen in den Gewinn, nicht in den Einsatz (sonst wäre er ≤ 0 möglich) */
  investedE6: bigint;
  payoutE6: bigint;
  pnlE6: bigint;
  /** Gewinn relativ zum Einsatz in bps */
  pnlBps: number;
  entryPriceBps: number;
  sharesE6: bigint;
  /** Wahrscheinlichkeit der Gewinnerseite über das Battle, x 0..1, p in bps; höchstens 60 Punkte */
  series: { x: number; p: number }[];
  /** x des ersten Kaufs, null wenn außerhalb des Verlaufs */
  entryX: number | null;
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

export const SERIES_POINTS = 60;

/** Verlauf auf höchstens SERIES_POINTS Punkte verdichten (gleichmäßige Indizes, erster und letzter bleiben). */
export const condense = <T>(points: T[], max = SERIES_POINTS): T[] => {
  if (points.length <= max) return points;
  const out: T[] = [];
  for (let i = 0; i < max; i++) out.push(points[Math.round((i * (points.length - 1)) / (max - 1))]!);
  return out;
};

export const shareCardData = (battle: ShareBattle, trades: ShareTrade[], ticks: { t: number; pModel: number }[]): ShareCard | null => {
  if (battle.status !== 'resolved' || !battle.winner) return null;
  const side = battle.winner;
  const sum = (f: (t: ShareTrade) => boolean, pick: (t: ShareTrade) => bigint) => trades.filter(f).reduce((s, t) => s + pick(t), 0n);
  const bought = sum((t) => t.kind === 'buy', (t) => t.collateralE6);
  const sold = sum((t) => t.kind === 'sell', (t) => t.collateralE6);
  const payoutE6 = sum((t) => t.kind === 'claim', (t) => t.collateralE6);
  const pnlE6 = payoutE6 + sold - bought;
  if (payoutE6 <= 0n || pnlE6 <= 0n) return null;
  const boughtSide = sum((t) => t.kind === 'buy' && t.side === side, (t) => t.collateralE6);
  const sharesSide = sum((t) => t.kind === 'buy' && t.side === side, (t) => t.sharesE6);
  const investedE6 = bought;
  const entryPriceBps = sharesSide > 0n ? Number((boughtSide * 10_000n) / sharesSide) : 0;
  const t0 = ticks[0]?.t ?? null;
  const t1 = ticks[ticks.length - 1]?.t ?? null;
  const span = t0 != null && t1 != null && t1 > t0 ? t1 - t0 : null;
  const series = condense(ticks).map((k) => ({ x: span ? (k.t - t0!) / span : 0, p: side === 'A' ? k.pModel : 10_000 - k.pModel }));
  const firstBuy = trades.find((t) => t.kind === 'buy' && t.side === side)?.t ?? null;
  const entryX = span && firstBuy != null && firstBuy >= t0! && firstBuy <= t1! ? (firstBuy - t0!) / span : null;
  return {
    battleId: battle.battleId,
    settledMs: battle.endMs ?? (trades[trades.length - 1]?.t ?? Date.now()),
    creatorA: battle.creatorA,
    creatorB: battle.creatorB,
    scoreA: battle.finalScoreA,
    scoreB: battle.finalScoreB,
    winner: side,
    side,
    investedE6,
    payoutE6,
    pnlE6,
    pnlBps: investedE6 > 0n ? Number((pnlE6 * 10_000n) / investedE6) : 0,
    entryPriceBps,
    sharesE6: sharesSide,
    series,
    entryX,
  };
};

const creatorOf = (c: { displayId: string; nickname: string; avatar: string | null } | null, fallbackId: string | null): ShareCreator =>
  c ? { displayId: c.displayId, nickname: c.nickname || c.displayId, avatar: c.avatar } : { displayId: fallbackId ?? 'unknown', nickname: fallbackId ?? 'unknown', avatar: null };

/** Karte aus DB-Zeilen; null, wenn Battle oder Markt fehlen, der Markt nicht aufgelöst ist oder die Wallet nicht gewonnen hat. */
export const readShareCard = async (battleId: string, wallet: string): Promise<ShareCard | null> => {
  const row = await battleWithCreators(battleId);
  if (!row?.market) return null;
  const [trades, ticks] = await Promise.all([tradesOfWalletOnMarket(wallet, row.market.pubkey), ticksOf(battleId)]);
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
    ticks,
  );
};
