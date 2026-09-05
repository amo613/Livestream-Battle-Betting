// Lesepfade für die Web-App (Route-Handler / TanStack Query). Builder, awaitbar.
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { db } from '../client.ts';
import { faucetGrants, markets, trades, vaultSnapshots } from '../schema.ts';

/** Vault-Snapshots ab Zeitpunkt (Basis für NAV-Chart und 7-Tage-APR). */
export const vaultSnapshotsSince = (sinceMs: number) => db.select().from(vaultSnapshots).where(gte(vaultSnapshots.t, sinceMs)).orderBy(vaultSnapshots.t);

/** Trades (inkl. Claims als kind 'claim') aller Wallets eines Nutzers, neueste zuerst. */
export const tradesOf = (users: string[]) =>
  db.select().from(trades).where(inArray(trades.user, users)).orderBy(desc(trades.t)).limit(500);

export type TradeRow = typeof trades.$inferInsert;
export const insertTrades = (rows: TradeRow[]) => (rows.length ? db.insert(trades).values(rows).onConflictDoNothing() : Promise.resolve());

/** Alle Trades auf abgeschlossenen Märkten mit Status und Gewinner; die Realized-Regel rechnet in TS (domain/rules/realized). */
// ponytail: liest alle Trades abgeschlossener Märkte; Upgrade-Pfad bei > 100k Zeilen: Aggregat je (user, market) materialisieren
export const tradesOnFinalizedMarkets = () =>
  db
    .select({ user: trades.user, market: trades.market, side: trades.side, kind: trades.kind, shares: trades.shares, collateral: trades.collateral, status: markets.status, winner: markets.winner })
    .from(trades)
    .innerJoin(markets, and(eq(markets.pubkey, trades.market), inArray(markets.status, ['resolved', 'void'])));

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
