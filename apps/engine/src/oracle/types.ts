// Interner Tracker-Zustand des Oracles (Recorder-Sicht). Nach außen gehen nur die Domänentypen
// aus @cbm/domain/types (BattleTick, BattleSummary), gebaut in resolver.ts.
import type { Source } from "@cbm/domain/types";

export interface HostInfo {
  userId: string;
  displayId: string;
  nickname: string;
  roomId: string | null;
  avatar: string | null;
  streamUrl: string | null;
}

export interface ResultEntry {
  result: number; // 0 WIN, 1 LOSE, 2 DRAW
  score: number;
  diamondScore: number;
}

export interface BattleEvent {
  t: number;
  type: string;
  detail?: unknown;
}

export interface BattleState {
  battleId: string;
  roomId: string;
  hostUserId: string;
  hostDisplayId: string;
  rivalUserId: string | null;
  hosts: Record<string, HostInfo>;
  scores: Record<string, number>;
  viewers: number;
  status: number | null; // battle/info battle_settings.status: 0 not started, 1 started, 2 finished, 3 punish started, 4 punish finished
  finished: number | null; // room/info link_mic.battle_settings.finished
  battleType: number | null;
  startTimeMs: number | null;
  durationS: number | null;
  extraDurationS: number | null;
  endTimeMs: number | null;
  result: Record<string, ResultEntry> | null;
  resultFirstSeenAt: number | null;
  resultGoneAt: number | null;
  endedAt: number | null;
  endReason: string | null;
  closeReason: string | null; // gesetzt, wenn der Tracker das Battle abgeschlossen hat
  detectedAt: number;
  lastPollAt: number;
  /** letzter Poll, in dem TikTok dieses Battle noch gemeldet hat (Room-Link-Mic oder battle/info); Basis für „gone“ */
  lastSeenAt: number;
  /** letzter Poll, der Scores geliefert hat (Datenlücken-Regel); lastPollAt zählt auch leere Polls */
  lastScoreAt: number;
  polls: number;
  pollErrors: number;
  durationChanges: number;
  streamUrl: string | null;
  regions: string[];
  events: BattleEvent[];
  sources: { poll: Source };
  history: { t: number; scores: Record<string, number> }[];
  raw: { linkMic: unknown; battleInfo: unknown };
}

