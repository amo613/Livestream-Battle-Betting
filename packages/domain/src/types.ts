// Domänentypen. Alles, was Grenzen überschreitet (Oracle → Engine → Chain → Web), ist hier
// typisiert. int64-IDs von TikTok sind Strings. Zeitstempel sind Epoch-Millisekunden.

export type Source = 'selfmade-poll' | 'euler-ws' | 'browser-ws';

export const SOURCE_LABEL: Record<Source, string> = {
  'selfmade-poll': 'Selfmade Scraping (unsigniertes Polling)',
  'euler-ws': 'Euler Stream WebSocket',
  'browser-ws': 'Headless Browser WebSocket (selfmade)',
};

export interface Creator {
  userId: string;
  displayId: string;
  nickname: string;
  avatar: string | null;
}

/** Ein Oracle-Tick: Zustand eines Battles zu einem Zeitpunkt. */
export interface BattleTick {
  battleId: string;
  t: number;
  scoreA: number;
  scoreB: number;
  /** verbleibende Sekunden, aus start_time_ms + duration − now */
  tauS: number;
  durationS: number;
  status: number | null;
  source: Source;
}

export type BattleStatus = 'running' | 'ended' | 'resolved' | 'void';

export interface BattleSummary {
  battleId: string;
  roomId: string;
  creatorA: Creator; // Host des getrackten Rooms
  creatorB: Creator;
  rivalRoomId: string | null;
  startMs: number | null;
  durationS: number;
  endMs: number | null;
  scoreA: number;
  scoreB: number;
  viewers: number;
  status: BattleStatus;
  winner: 'A' | 'B' | null;
  voidReason: string | null;
  battleType: number | null;
  streamUrlA: string | null;
  streamUrlB: string | null;
  detectedAt: number;
  /** regionale TikTok-Feeds, in denen der Room gefunden wurde (Codes wie DE, TR); nicht der Sitz des Creators */
  regions: string[];
  history: { t: number; a: number; b: number }[];
}

export type MarketStatus = 'open' | 'suspended' | 'resolved' | 'void';

/** Markt-Zustand, wie die Engine ihn per WebSocket pusht (Spiegel des On-Chain-Accounts). */
export interface MarketState {
  battleId: string;
  pubkey: string;
  status: MarketStatus;
  /** Preis der Seite A in bps (0..10000); B = 10000 − A */
  priceABps: number;
  pModelBps: number;
  tickId: number;
  tauS: number;
  l: bigint | string;
  rA: bigint | string;
  rB: bigint | string;
  sharesOutA: bigint | string;
  sharesOutB: bigint | string;
  collateralIn: bigint | string;
  /** schon aus dem LP-Kapital gezogen; Teil der Exposure (vault.rs) */
  housePaid: bigint | string;
  /** Σ Kostenbasis; Teil der Exposure (vault.rs) */
  costBasisTotal: bigint | string;
  eMax: bigint | string;
  feeBps: number;
  winner: 'A' | 'B' | null;
  priceHistory: { t: number; pA: number }[];
}

export type WsMessage =
  | { type: 'snapshot'; t: number; battles: BattleSummary[]; markets: MarketState[] }
  | { type: 'battle'; t: number; battle: BattleSummary }
  | { type: 'market'; t: number; market: MarketState }
  | { type: 'removed'; t: number; battleId: string };

/** Payload, den der Keeper on-chain postet (Struct `TickPayload` im Programm). */
export interface TickPayload {
  scoreA: bigint;
  scoreB: bigint;
  tauS: number;
  pModelBps: number;
  tickId: bigint;
}

export type VoidReason = 'draw' | 'cut_short' | 'room_offline' | 'no_result' | 'data_gap' | 'non_1v1' | 'unreachable';
