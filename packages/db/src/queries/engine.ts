// Schreibpfade der Engine. Funktionen geben Drizzle-Builder zurück (awaitbar), damit sie ohne DB per
// .toSQL() geprüft werden können.
import { inArray, lt, sql } from 'drizzle-orm';
import type { Creator } from '@cbm/domain/types';
import { db } from '../client.ts';
import { battles, creators, events, markets, ticks, vaultSnapshots } from '../schema.ts';

export const upsertCreator = (c: Creator, now: number) =>
  db
    .insert(creators)
    .values({ userId: c.userId, displayId: c.displayId, nickname: c.nickname, avatar: c.avatar, updatedMs: now })
    .onConflictDoUpdate({
      target: creators.userId,
      set: { displayId: c.displayId, nickname: c.nickname, avatar: c.avatar, updatedMs: now },
    });

export type BattleRow = typeof battles.$inferInsert;

export const upsertBattle = (b: BattleRow) =>
  db
    .insert(battles)
    .values(b)
    .onConflictDoUpdate({
      target: battles.battleId,
      set: {
        creatorB: b.creatorB,
        battleType: b.battleType,
        startMs: b.startMs,
        endMs: b.endMs,
        durationS: b.durationS,
        status: b.status,
        winner: b.winner,
        voidReason: b.voidReason,
        finalScoreA: b.finalScoreA,
        finalScoreB: b.finalScoreB,
      },
    });

export const insertTick = (t: typeof ticks.$inferInsert) => db.insert(ticks).values(t).onConflictDoNothing();

export type MarketRow = typeof markets.$inferInsert;

export const upsertMarket = (m: MarketRow) =>
  db
    .insert(markets)
    .values(m)
    .onConflictDoUpdate({
      target: markets.battleId,
      set: { status: m.status, pLast: m.pLast, winner: m.winner, voidReason: m.voidReason, resolvedTx: m.resolvedTx, updatedMs: m.updatedMs },
    });

export const insertEvent = (type: string, battleId: string | null, payload: unknown, t: number) =>
  db.insert(events).values({ t, type, battleId, payload });

/** Ratings der Creator; fehlende bekommen den Startwert nicht hier, sondern beim Aufrufer (1500). */
export const getRatings = async (userIds: string[]): Promise<Map<string, number>> => {
  if (!userIds.length) return new Map();
  const rows = await db.select({ userId: creators.userId, rating: creators.rating }).from(creators).where(inArray(creators.userId, userIds));
  return new Map(rows.map((r) => [r.userId, r.rating]));
};

/** Nach einem aufgelösten 1v1: neues Rating, Battle-Zähler, Sieg-Zähler. */
export const updateRatings = async (
  a: { userId: string; rating: number; won: boolean },
  b: { userId: string; rating: number; won: boolean },
  now: number,
) => {
  for (const c of [a, b]) {
    await db
      .update(creators)
      .set({ rating: c.rating, battles: sql`${creators.battles} + 1`, wins: sql`${creators.wins} + ${c.won ? 1 : 0}`, updatedMs: now })
      .where(sql`${creators.userId} = ${c.userId}`);
  }
};

/** Rohdaten-Retention: Ticks und Events älter als beforeMs löschen (PLAN §8: 30 Tage). */
export const pruneOlderThan = async (beforeMs: number) => {
  await db.delete(ticks).where(lt(ticks.t, beforeMs));
  await db.delete(events).where(lt(events.t, beforeMs));
};

/** Vault-Snapshot (alle 5 min vom Keeper), Basis für die APR-Anzeige. */
export const insertVaultSnapshot = (s: { t: number; ownedLiquidity: bigint; totalShares: bigint; navPerShare: bigint; feePool: bigint; totalLocked: bigint }) =>
  db.insert(vaultSnapshots).values(s).onConflictDoNothing();
