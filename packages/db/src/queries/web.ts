// Lesepfade für die Web-App (Route-Handler / TanStack Query). Builder, awaitbar.
import { and, desc, eq, gte, ilike, inArray, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db } from '../client.ts';
import { battles, creatorClaims, creators, faucetGrants, markets, ticks, trades, vaultSnapshots } from '../schema.ts';

/** Vault-Snapshots ab Zeitpunkt (Basis für NAV-Chart und 7-Tage-APR). */
/** Älteste und neueste Momentaufnahme seit `sinceMs` (7-Tage-APR braucht nur die beiden Enden, nicht ~2.000 Zeilen). */
export const vaultSnapshotBounds = async (sinceMs: number) => {
  const [first, last] = await Promise.all([
    db.select().from(vaultSnapshots).where(gte(vaultSnapshots.t, sinceMs)).orderBy(vaultSnapshots.t).limit(1),
    db.select().from(vaultSnapshots).where(gte(vaultSnapshots.t, sinceMs)).orderBy(desc(vaultSnapshots.t)).limit(1),
  ]);
  return { first: first[0] ?? null, last: last[0] ?? null };
};

/** Trades (inkl. Claims als kind 'claim') aller Wallets eines Nutzers, neueste zuerst. */
export const tradesOf = (users: string[]) =>
  db.select().from(trades).where(inArray(trades.user, users)).orderBy(desc(trades.t)).limit(500);

export type TradeRow = typeof trades.$inferInsert;
export const insertTrades = (rows: TradeRow[]) => (rows.length ? db.insert(trades).values(rows).onConflictDoNothing() : Promise.resolve());

/** Alle Trades auf abgeschlossenen Märkten mit Status und Gewinner; die Realized-Regel rechnet in TS (domain/rules/realized). */
// ponytail: liest alle Trades abgeschlossener Märkte; Upgrade-Pfad bei > 100k Zeilen: Aggregat je (user, market) materialisieren
export const tradesOnFinalizedMarkets = () =>
  db
    .select({ user: trades.user, market: trades.market, side: trades.side, kind: trades.kind, shares: trades.shares, collateral: trades.collateral, t: trades.t, status: markets.status, winner: markets.winner })
    .from(trades)
    .innerJoin(markets, and(eq(markets.pubkey, trades.market), inArray(markets.status, ['resolved', 'void'])));

// ---- Creator-Datenbank (Creator-Seite, Suche, Rangliste) ----

export type CreatorRow = typeof creators.$inferSelect;

/** Teilstring über Handle und Anzeigename; Handle-Treffer zuerst, dann nach Elo. */
export const searchCreators = (q: string, limit = 8) =>
  db
    .select()
    .from(creators)
    .where(or(ilike(creators.displayId, `%${q}%`), ilike(creators.nickname, `%${q}%`)))
    .orderBy(sql`case when ${creators.displayId} ilike ${q + '%'} then 0 else 1 end`, desc(creators.rating))
    .limit(limit);

export const creatorByHandle = (handle: string) => db.select().from(creators).where(ilike(creators.displayId, handle)).limit(1);
export const creatorById = (userId: string) => db.select().from(creators).where(eq(creators.userId, userId)).limit(1);

/** Profil aus TikTok in die Zeile schreiben (Elo, Battles, Siege bleiben unberührt). */
export const upsertCreatorProfile = (p: { userId: string; displayId: string; nickname: string; avatar: string | null; avatarLarge: string | null; secUid: string | null; followers: number | null; bio: string }, now: number) =>
  db
    .insert(creators)
    .values({ ...p, updatedMs: now, profileSeenMs: now })
    .onConflictDoUpdate({
      target: creators.userId,
      set: { displayId: p.displayId, nickname: p.nickname, avatar: p.avatar, avatarLarge: p.avatarLarge, secUid: p.secUid, followers: p.followers, bio: p.bio, profileSeenMs: now, updatedMs: now },
    });

/** Battles eines Creators, neueste zuerst, mit beiden Creator-Zeilen für die Anzeige. */
const opponentA = alias(creators, 'opp_a');
const opponentB = alias(creators, 'opp_b');
export const battlesOfCreator = (userId: string, limit = 20) =>
  db
    .select({ battle: battles, creatorA: opponentA, creatorB: opponentB, market: markets })
    .from(battles)
    .leftJoin(opponentA, eq(opponentA.userId, battles.creatorA))
    .leftJoin(opponentB, eq(opponentB.userId, battles.creatorB))
    .leftJoin(markets, eq(markets.battleId, battles.battleId))
    .where(or(eq(battles.creatorA, userId), eq(battles.creatorB, userId)))
    .orderBy(desc(battles.detectedMs))
    .limit(limit);

/** Rang = 1 + Anzahl Creator mit höherem Elo (nur Creator mit mindestens einem entschiedenen Battle). */
export const creatorRank = async (rating: number): Promise<number> => {
  const [r] = await db.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(creators).where(and(sql`${creators.rating} > ${rating}`, sql`${creators.battles} > 0`));
  return (r?.n ?? 0) + 1;
};

export const topCreators = (limit = 50) =>
  db.select().from(creators).where(sql`${creators.battles} > 0`).orderBy(desc(creators.rating), desc(creators.wins)).limit(limit);

type FaucetRule = { ok: true } | { ok: false; reason: string; retryAt: number };

/**
 * Faucet-Grant unter einer Nutzer-Sperre reservieren: Historie lesen, Regel prüfen und einfügen laufen in
 * EINER Transaktion mit pg_advisory_xact_lock, damit parallele Klicks nicht beide durchkommen (Check-then-act).
 */
export const reserveFaucetGrant = async (
  userId: string,
  grant: Omit<typeof faucetGrants.$inferInsert, 'userId'>,
  rule: (grantTimes: number[]) => FaucetRule,
  sinceMs: number,
): Promise<{ ok: true; grants: number } | { ok: false; reason: string; retryAt: number }> =>
  db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${userId}))`);
    const history = await tx
      .select({ t: faucetGrants.t })
      .from(faucetGrants)
      .where(and(eq(faucetGrants.userId, userId), gte(faucetGrants.t, sinceMs)));
    const r = rule(history.map((h) => h.t));
    if (!r.ok) return r;
    await tx.insert(faucetGrants).values({ ...grant, userId });
    return { ok: true, grants: history.length + 1 };
  });

/** Reservierung zurücknehmen, wenn das Minten danach gescheitert ist. */
export const deleteFaucetGrant = (userId: string, t: number) => db.delete(faucetGrants).where(and(eq(faucetGrants.userId, userId), eq(faucetGrants.t, t)));

export const marketsByPubkeys = (pubkeys: string[]) => (pubkeys.length ? db.select().from(markets).where(inArray(markets.pubkey, pubkeys)) : Promise.resolve([] as (typeof markets.$inferSelect)[]));

// ---- Creator-Beteiligung und Verifikation (PLAN §14) ----

export type CreatorClaimRow = typeof creatorClaims.$inferSelect;

export const creatorClaimOf = async (privyUser: string): Promise<CreatorClaimRow | null> => (await db.select().from(creatorClaims).where(eq(creatorClaims.privyUser, privyUser)).limit(1))[0] ?? null;

/** Neuer Code ersetzt den alten; der Versuchszähler bleibt (ein neuer Code umgeht das Limit nicht). */
export const upsertCreatorClaim = (row: { privyUser: string; creatorUserId: string; handle: string; code: string; expiresMs: number }) =>
  db
    .insert(creatorClaims)
    .values(row)
    .onConflictDoUpdate({ target: creatorClaims.privyUser, set: { creatorUserId: row.creatorUserId, handle: row.handle, code: row.code, expiresMs: row.expiresMs } });

export const bumpCreatorClaimAttempts = (privyUser: string) => db.update(creatorClaims).set({ attempts: sql`${creatorClaims.attempts} + 1` }).where(eq(creatorClaims.privyUser, privyUser));

export const deleteCreatorClaim = (privyUser: string) => db.delete(creatorClaims).where(eq(creatorClaims.privyUser, privyUser));

export const setCreatorOwner = (userId: string, ownerPrivyUser: string, ownerWallet: string, verifiedMs: number) =>
  db.update(creators).set({ ownerPrivyUser, ownerWallet, verifiedMs }).where(eq(creators.userId, userId));

export const creatorsOwnedBy = (privyUser: string) => db.select().from(creators).where(eq(creators.ownerPrivyUser, privyUser)).orderBy(desc(creators.verifiedMs));

/** Creator-Anteil der Gebühren seit `sinceMs` auf allen Märkten, auf denen dieser Creator eine Seite war (Statistik, nicht der Kontostand). */
export const creatorFeesSince = async (userId: string, sinceMs: number): Promise<bigint> => {
  const [r] = await db
    .select({ sum: sql<string>`coalesce(sum(${trades.creatorFee}), 0)` })
    .from(trades)
    .innerJoin(markets, eq(markets.pubkey, trades.market))
    .innerJoin(battles, eq(battles.battleId, markets.battleId))
    .where(and(gte(trades.t, sinceMs), or(and(eq(trades.side, 'A'), eq(battles.creatorA, userId)), and(eq(trades.side, 'B'), eq(battles.creatorB, userId)))));
  return BigInt(r?.sum ?? '0');
};

// ---- Gewinn-Karte (PLAN §15.3) ----

export const battleWithCreators = async (battleId: string) => {
  const [row] = await db
    .select({ battle: battles, creatorA: opponentA, creatorB: opponentB, market: markets })
    .from(battles)
    .leftJoin(opponentA, eq(opponentA.userId, battles.creatorA))
    .leftJoin(opponentB, eq(opponentB.userId, battles.creatorB))
    .leftJoin(markets, eq(markets.battleId, battles.battleId))
    .where(eq(battles.battleId, battleId))
    .limit(1);
  return row ?? null;
};

/** Trades einer Wallet auf einem Markt, älteste zuerst. */
export const tradesOfWalletOnMarket = (wallet: string, marketPubkey: string) =>
  db.select().from(trades).where(and(eq(trades.user, wallet), eq(trades.market, marketPubkey))).orderBy(trades.t);

/** Modellpreis-Verlauf eines Battles (Ticks werden nur bei Score-Änderung geschrieben). */
export const ticksOf = (battleId: string) => db.select({ t: ticks.t, pModel: ticks.pModel }).from(ticks).where(eq(ticks.battleId, battleId)).orderBy(ticks.t);
