// Schreibpfade der Engine. Funktionen geben Drizzle-Builder zurück (awaitbar), damit sie ohne DB per
// .toSQL() geprüft werden können.
import { and, eq, inArray, lt, sql } from 'drizzle-orm';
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
        regions: b.regions,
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
      set: { status: m.status, pLast: m.pLast, winner: m.winner, voidReason: m.voidReason, resolvedTx: m.resolvedTx, updatedMs: m.updatedMs, series: m.series },
    });

export const insertEvent = (type: string, battleId: string | null, payload: unknown, t: number) =>
  db.insert(events).values({ t, type, battleId, payload });

/** Ereignis aus einer Transaktion höchstens einmal (Web und Keeper können dieselbe Signatur ingestieren). */
export const insertEventOnce = async (type: string, battleId: string | null, payload: { signature: string } & Record<string, unknown>, t: number) => {
  const [dup] = await db
    .select({ id: events.id })
    .from(events)
    .where(and(eq(events.type, type), sql`${events.payload} ->> 'signature' = ${payload.signature}`, sql`${events.payload} ->> 'creatorId' = ${String(payload.creatorId ?? '')}`))
    .limit(1);
  if (dup) return;
  await db.insert(events).values({ t, type, battleId, payload });
};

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

// ---- Creator-Beteiligung (PLAN §14): die DB ist die Warteschlange für credit_creators (kein getProgramAccounts) ----

/**
 * Abgeschlossene Märkte, deren Gutschrift noch aussteht (null) und die noch Versuche übrig haben, älteste zuerst. Der
 * Aufruf BEANSPRUCHT sie: `credit_attempts` wird atomar erhöht, damit zwei Engine-Prozesse (Redeploy-Überlappung) oder
 * zwei Läufe dieselbe Gutschrift nicht doppelt anstoßen. Märkte, die gerade erst abgeschlossen wurden, bleiben dem
 * direkten Weg (afterSettlement) überlassen.
 */
export const claimMarketsAwaitingCreatorCredit = async (maxAttempts: number, settledBeforeMs: number, limit = 50): Promise<{ battleId: string; attempts: number }[]> => {
  const rows = await db.execute(sql`
    UPDATE ${markets} SET credit_attempts = credit_attempts + 1
    WHERE battle_id IN (
      SELECT battle_id FROM ${markets}
      WHERE status IN ('resolved', 'void') AND creators_credited_ms IS NULL AND credit_attempts < ${maxAttempts} AND updated_ms < ${settledBeforeMs}
      ORDER BY updated_ms LIMIT ${limit} FOR UPDATE SKIP LOCKED
    )
    RETURNING battle_id, credit_attempts`);
  return (rows.rows as { battle_id: string; credit_attempts: number }[]).map((r) => ({ battleId: r.battle_id, attempts: r.credit_attempts }));
};

export const markCreatorsCredited = (battleId: string, ms: number) => db.update(markets).set({ creatorsCreditedMs: ms }).where(eq(markets.battleId, battleId));

export const bumpCreditAttempts = (battleId: string) => db.update(markets).set({ creditAttempts: sql`${markets.creditAttempts} + 1` }).where(eq(markets.battleId, battleId));

// ---- Markt-Konten schließen (PLAN §14.7): DB-Warteschlange wie bei den Creator-Gutschriften ----

export const claimMarketsAwaitingClose = async (maxAttempts: number, settledBeforeMs: number, limit = 100): Promise<{ battleId: string; attempts: number }[]> => {
  const rows = await db.execute(sql`
    UPDATE ${markets} SET close_attempts = close_attempts + 1
    WHERE battle_id IN (
      SELECT battle_id FROM ${markets}
      WHERE status IN ('resolved', 'void') AND closed_ms IS NULL AND creators_credited_ms IS NOT NULL
        AND close_attempts < ${maxAttempts} AND updated_ms < ${settledBeforeMs}
      ORDER BY updated_ms LIMIT ${limit} FOR UPDATE SKIP LOCKED
    )
    RETURNING battle_id, close_attempts`);
  return (rows.rows as { battle_id: string; close_attempts: number }[]).map((r) => ({ battleId: r.battle_id, attempts: r.close_attempts }));
};

export const markMarketClosed = (battleId: string, ms: number) => db.update(markets).set({ closedMs: ms }).where(eq(markets.battleId, battleId));

/** Abschluss laut Chain-Event (MarketResolved/MarketVoided), adressiert über den Markt-Pubkey: Spiegel für Märkte, die kein
 *  laufender Prozess mehr kennt (Keeper-Sweep nach Neustart, Befund 13.09.2026: 560 Zeilen blieben „open“). */
/** Abgleich (keeper/reconcile.ts): offene Zeilen, die seit `notUpdatedSinceMs` niemand angefasst hat. */
export const staleOpenMarkets = (notUpdatedSinceMs: number, limit: number) =>
  db
    .select({ battleId: markets.battleId, pubkey: markets.pubkey })
    .from(markets)
    .where(and(eq(markets.status, 'open'), lt(markets.updatedMs, notUpdatedSinceMs)))
    .orderBy(markets.updatedMs)
    .limit(limit);

export const markMarketSettled = (pubkey: string, s: { status: 'resolved' | 'void'; winner: 'A' | 'B' | null; voidReason: string | null }, ms: number) =>
  db.update(markets).set({ status: s.status, winner: s.winner, voidReason: s.voidReason, updatedMs: ms }).where(eq(markets.pubkey, pubkey));

export const bumpCloseAttempts = (battleId: string) => db.update(markets).set({ closeAttempts: sql`${markets.closeAttempts} + 1` }).where(eq(markets.battleId, battleId));
