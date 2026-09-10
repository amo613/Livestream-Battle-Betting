// Adapter Postgres: einzige Stelle, an der die Engine in die DB schreibt. Fehler werden geloggt und
// gezählt, nie nach oben geworfen (das Oracle läuft weiter, wenn Neon hakt).
import { pool } from "@cbm/db/client";
import { getRatings, insertEvent, insertTick, pruneOlderThan, updateRatings, upsertBattle, upsertCreator, upsertMarket, type BattleRow, type MarketRow, claimMarketsAwaitingCreatorCredit, markCreatorsCredited, bumpCreditAttempts, claimMarketsAwaitingClose, markMarketClosed, bumpCloseAttempts } from "@cbm/db/queries/engine";
import { ELO_START } from "@cbm/domain/rating/elo";
import type { BattleTick, Creator } from "@cbm/domain/types";
import * as metrics from "../oracle/metrics.ts";

const guard = <T>(what: string, p: Promise<T>): Promise<T | undefined> =>
  p.then(
    (v) => v,
    (e: any) => {
      metrics.inc("db_errors");
      console.error(`db ${what}: ${e?.message || e}`);
      return undefined;
    },
  );

const lastTickScores = new Map<string, string>();

export const dbAdapter = {
  creator: (c: Creator) => guard("creator", upsertCreator(c, Date.now())),
  battle: (row: BattleRow) => guard("battle", upsertBattle(row)),
  /** Sparse: nur schreiben, wenn sich die Scores seit dem letzten geschriebenen Tick geändert haben. */
  tick: (t: BattleTick, pModel: number) => {
    const key = `${t.scoreA}:${t.scoreB}`;
    if (lastTickScores.get(t.battleId) === key) return Promise.resolve(undefined);
    lastTickScores.set(t.battleId, key);
    return guard("tick", insertTick({ battleId: t.battleId, t: t.t, scoreA: t.scoreA, scoreB: t.scoreB, tau: t.tauS, pModel, source: t.source }));
  },
  forget: (battleId: string) => lastTickScores.delete(battleId),
  market: (row: MarketRow) => guard("market", upsertMarket(row)),
  event: (type: string, battleId: string | null, payload: unknown) => guard("event", insertEvent(type, battleId, payload, Date.now())),
  /** null, wenn die DB nicht antwortet: dann kein Elo-Update (sonst würden echte Ratings mit 1500 überschrieben). */
  ratings: async (userIds: string[]): Promise<number[] | null> => {
    const m = await guard("ratings", getRatings(userIds));
    return m ? userIds.map((u) => m.get(u) ?? ELO_START) : null;
  },
  updateRatings: (a: { userId: string; rating: number; won: boolean }, b: { userId: string; rating: number; won: boolean }) =>
    guard("updateRatings", updateRatings(a, b, Date.now())),
  prune: (beforeMs: number) => guard("prune", pruneOlderThan(beforeMs)),
  /** Creator-Gutschriften (PLAN §14): DB als Warteschlange, damit kein Settlement ohne credit_creators bleibt. */
  claimMarketsAwaitingCreatorCredit: (maxAttempts: number, settledBeforeMs: number) => guard("awaitingCredit", claimMarketsAwaitingCreatorCredit(maxAttempts, settledBeforeMs)),
  markCreatorsCredited: (battleId: string) => guard("markCredited", markCreatorsCredited(battleId, Date.now())),
  bumpCreditAttempts: (battleId: string) => guard("bumpCredit", bumpCreditAttempts(battleId)),
  /** Markt-Konten schließen (PLAN §14.7) */
  claimMarketsAwaitingClose: (maxAttempts: number, settledBeforeMs: number) => guard("awaitingClose", claimMarketsAwaitingClose(maxAttempts, settledBeforeMs)),
  markMarketClosed: (battleId: string) => guard("markClosed", markMarketClosed(battleId, Date.now())),
  bumpCloseAttempts: (battleId: string) => guard("bumpClose", bumpCloseAttempts(battleId)),
  close: () => pool.end(),
};

export type DbPort = typeof dbAdapter;
