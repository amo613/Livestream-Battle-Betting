// Trader-Rangliste aus Trade-Zeilen: realisiert je Wallet (Regel aus realized.ts), wahlweise nur die laufende Woche,
// plus Serie (aufeinanderfolgende gewonnene Märkte, jüngster zuerst). Reine Funktion, eine Quelle für Seite und Navi.
import { realizedByMarket, type RealizedMarket, type RealizedTrade } from './realized.ts';

export interface RankTrade extends RealizedTrade {
  user: string;
  t: number;
  status: RealizedMarket['status'];
  winner: RealizedMarket['winner'];
}

export type RankPeriod = 'all' | 'week';

export interface RankRow {
  user: string;
  realized: bigint;
  tradeCount: number;
  marketCount: number;
  /** > 0: Siege in Folge, < 0: Verluste in Folge (nach letztem Trade je Markt geordnet) */
  streak: number;
}

/** Montag 00:00 UTC der Woche, in der `now` liegt. */
export const weekStartMs = (now: number): number => {
  const d = new Date(now);
  const day = (d.getUTCDay() + 6) % 7; // Montag = 0
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day);
};

export const rankUsers = (trades: RankTrade[], period: RankPeriod, now: number): RankRow[] => {
  const since = period === 'week' ? weekStartMs(now) : 0;
  const byUser = new Map<string, RankTrade[]>();
  for (const t of trades) if (t.t >= since) byUser.set(t.user, [...(byUser.get(t.user) ?? []), t]);
  const rows: RankRow[] = [];
  for (const [user, ts] of byUser) {
    const marketOf = new Map(ts.map((t) => [t.market, { status: t.status, winner: t.winner }]));
    const realized = realizedByMarket(ts, (m) => marketOf.get(m));
    if (!realized.size) continue;
    const lastT = new Map<string, number>();
    for (const t of ts) lastT.set(t.market, Math.max(lastT.get(t.market) ?? 0, t.t));
    let streak = 0;
    for (const [market, pnl] of [...realized].sort((a, b) => (lastT.get(b[0]) ?? 0) - (lastT.get(a[0]) ?? 0))) {
      if (pnl === 0n) continue;
      const dir = pnl > 0n ? 1 : -1;
      if (streak === 0 || Math.sign(streak) === dir) streak += dir;
      else break;
      void market;
    }
    rows.push({ user, realized: [...realized.values()].reduce((a, b) => a + b, 0n), tradeCount: ts.length, marketCount: realized.size, streak });
  }
  return rows.sort((a, b) => (b.realized > a.realized ? 1 : b.realized < a.realized ? -1 : 0));
};
