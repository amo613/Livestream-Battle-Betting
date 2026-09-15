// Postgres-Schema (PLAN.md §8). Read-Model neben der Chain; die Engine schreibt Battles/Ticks/Märkte,
// Trades schreibt, wer die Tx sendet (Web-Route, Keeper-Crank) aus den Programm-Events; Positionen kommen von der Chain. TikTok-IDs sind text, Zeitstempel Epoch-ms (bigint als number),
// e6-Beträge bigint (mode 'bigint').
import { sql } from 'drizzle-orm';
import { bigint, index, integer, jsonb, pgTable, primaryKey, serial, text, doublePrecision } from 'drizzle-orm/pg-core';

const ms = (name: string) => bigint(name, { mode: 'number' });
const e6 = (name: string) => bigint(name, { mode: 'bigint' });

export const creators = pgTable('creators', {
  userId: text('user_id').primaryKey(),
  displayId: text('display_id').notNull(),
  nickname: text('nickname').notNull().default(''),
  avatar: text('avatar'),
  rating: doublePrecision('rating').notNull().default(1500),
  battles: integer('battles').notNull().default(0),
  wins: integer('wins').notNull().default(0),
  updatedMs: ms('updated_ms').notNull(),
  // Profil aus api-live/user/room (Creator-Seite, 06.09.2026); null, bis die Seite einmal aufgerufen wurde
  secUid: text('sec_uid'),
  avatarLarge: text('avatar_large'),
  followers: integer('followers'),
  bio: text('bio'),
  profileSeenMs: ms('profile_seen_ms'),
  // Creator-Beteiligung (PLAN §14): Besitzer nach der Bio-Verifikation; Kontostände kommen von der Chain
  ownerPrivyUser: text('owner_privy_user'),
  ownerWallet: text('owner_wallet'),
  verifiedMs: ms('verified_ms'),
});

/** Laufender Verifikationsversuch je Nutzer (PLAN §14): Code in der Bio, 30 min gültig. */
export const creatorClaims = pgTable('creator_claims', {
  privyUser: text('privy_user').primaryKey(),
  creatorUserId: text('creator_user_id').notNull(),
  handle: text('handle').notNull(),
  code: text('code').notNull(),
  expiresMs: ms('expires_ms').notNull(),
  attempts: integer('attempts').notNull().default(0),
});

export const battles = pgTable(
  'battles',
  {
    battleId: text('battle_id').primaryKey(),
    roomId: text('room_id').notNull(),
    creatorA: text('creator_a').notNull(),
    creatorB: text('creator_b'),
    battleType: integer('battle_type'),
    startMs: ms('start_ms'),
    endMs: ms('end_ms'),
    durationS: integer('duration_s'),
    status: text('status').notNull(), // running | ended | resolved | void
    winner: text('winner'), // A | B
    voidReason: text('void_reason'),
    finalScoreA: integer('final_score_a').notNull().default(0),
    finalScoreB: integer('final_score_b').notNull().default(0),
    detectedMs: ms('detected_ms').notNull(),
    /** regionale TikTok-Feeds, in denen der Room gefunden wurde (Codes wie DE, TR), nicht der Sitz des Creators (14.09.2026) */
    regions: text('regions').array().notNull().default(sql`'{}'::text[]`),
  },
  (t) => [index('battles_detected_idx').on(t.detectedMs)],
);

// ponytail: keine Tages-Partitionierung, Ticks sind sparse (nur bei Score-Änderung); partitionieren, wenn die Tabelle > 10 M Zeilen hat
export const ticks = pgTable(
  'ticks',
  {
    battleId: text('battle_id').notNull(),
    t: ms('t').notNull(),
    scoreA: integer('score_a').notNull(),
    scoreB: integer('score_b').notNull(),
    tau: integer('tau').notNull(),
    pModel: integer('p_model').notNull(), // bps
    source: text('source').notNull(),
  },
  (t) => [primaryKey({ columns: [t.battleId, t.t] })],
);

export const markets = pgTable('markets', {
  battleId: text('battle_id').primaryKey(),
  pubkey: text('pubkey').notNull(),
  status: text('status').notNull(), // open | suspended | resolved | void
  l0: e6('l0').notNull(),
  pOpen: integer('p_open').notNull(), // bps
  pLast: integer('p_last').notNull(),
  winner: text('winner'),
  voidReason: text('void_reason'),
  resolvedTx: text('resolved_tx'),
  openedMs: ms('opened_ms').notNull(),
  updatedMs: ms('updated_ms').notNull(),
  /** credit_creators gelandet (PLAN §14); null = steht aus, 0 = vor dem Feature abgeschlossen (nichts zu tun) */
  creatorsCreditedMs: ms('creators_credited_ms'),
  creditAttempts: integer('credit_attempts').notNull().default(0),
  /** close_market gelandet (PLAN §14.7); null = steht aus */
  closedMs: ms('closed_ms'),
  closeAttempts: integer('close_attempts').notNull().default(0),
  /** Preisverlauf der Seite A beim Abschluss auf 60 Punkte verdichtet ({t, p} in bps), für die Gewinn-Karte nach der Tick-Retention (14.09.2026) */
  series: jsonb('series').$type<{ t: number; p: number }[]>(),
});

export const trades = pgTable(
  'trades',
  {
    sig: text('sig').primaryKey(),
    market: text('market').notNull(),
    user: text('user').notNull(),
    side: text('side').notNull(), // A | B
    kind: text('kind').notNull(), // buy | sell
    shares: e6('shares').notNull(),
    collateral: e6('collateral').notNull(),
    price: integer('price').notNull(), // bps
    tickId: ms('tick_id').notNull(),
    t: ms('t').notNull(),
    /** Creator-Anteil der Gebühr (PLAN §14), 0 bei Claims */
    creatorFee: e6('creator_fee').notNull().default(sql`0`),
  },
  // Portfolio und Verlauf lesen je Wallet zeitlich sortiert: (user, t) deckt beides in einem Index
  (t) => [index('trades_user_t_idx').on(t.user, t.t), index('trades_market_idx').on(t.market)],
);

export const events = pgTable(
  'events',
  {
    id: serial('id').primaryKey(),
    t: ms('t').notNull(),
    type: text('type').notNull(),
    battleId: text('battle_id'),
    payload: jsonb('payload'),
  },
  (t) => [index('events_battle_idx').on(t.battleId)],
);

export const vaultSnapshots = pgTable('vault_snapshots', {
  t: ms('t').primaryKey(),
  ownedLiquidity: e6('owned_liquidity').notNull(),
  totalShares: e6('total_shares').notNull(),
  navPerShare: e6('nav_per_share').notNull(),
  feePool: e6('fee_pool').notNull(),
  totalLocked: e6('total_locked').notNull(),
});

export const faucetGrants = pgTable(
  'faucet_grants',
  {
    id: serial('id').primaryKey(),
    userId: text('user_id').notNull(),
    t: ms('t').notNull(),
    tusdc: e6('tusdc').notNull(),
    sol: e6('sol').notNull(), // Lamports
  },
  (t) => [index('faucet_user_t_idx').on(t.userId, t.t)],
);
