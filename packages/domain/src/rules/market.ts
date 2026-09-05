// Markt-Regeln (PLAN.md §1): wann öffnet ein Markt, wann ist er void, wer hat gewonnen.
import type { VoidReason } from '../types.ts';

export const OPEN_MIN_TAU_S = 90;
export const RESULT_TIMEOUT_MS = 60_000;
export const DATA_GAP_MS = 30_000;
export const BATTLE_TYPE_1V1 = 1;

export interface BattleFacts {
  battleType: number | null;
  anchors: number; // Anzahl Creator in anchors_info
  tauS: number;
  running: boolean; // Scores vorhanden, nicht beendet
}

/** Markt nur für laufende 1v1-Battles mit genug Restzeit. */
export const shouldOpenMarket = (f: BattleFacts): boolean =>
  f.running && f.battleType === BATTLE_TYPE_1V1 && f.anchors === 2 && f.tauS >= OPEN_MIN_TAU_S;

export interface SettlementFacts {
  /** battle_result aus battle/info: user_id → result (0 WIN, 1 LOSE, 2 DRAW) */
  result: Record<string, { result: number; score: number }> | null;
  hostUserId: string;
  rivalUserId: string | null;
  endedAt: number | null;
  now: number;
  lastTickAt: number;
  roomOffline: boolean;
  cutShort: boolean;
  battleType: number | null;
  anchors: number;
  scoreA: number;
  scoreB: number;
}

export type Settlement = { kind: 'win'; winner: 'A' | 'B' } | { kind: 'void'; reason: VoidReason } | { kind: 'pending' };

/**
 * Entscheidung aus den Oracle-Fakten. Reihenfolge: harte Void-Gründe, dann explizites
 * TikTok-Ergebnis, dann Timeouts. Scores werden nie zur Siegerermittlung benutzt.
 */
export const settle = (f: SettlementFacts): Settlement => {
  if (f.battleType !== null && f.battleType !== BATTLE_TYPE_1V1) return { kind: 'void', reason: 'non_1v1' };
  if (f.anchors > 2) return { kind: 'void', reason: 'non_1v1' };
  if (f.cutShort) return { kind: 'void', reason: 'cut_short' };
  if (f.roomOffline && !f.result) return { kind: 'void', reason: 'room_offline' };
  if (f.result) {
    const host = f.result[f.hostUserId];
    const rival = f.rivalUserId ? f.result[f.rivalUserId] : undefined;
    if (host?.result === 2 || rival?.result === 2) return { kind: 'void', reason: 'draw' };
    if (host?.result === 0) return { kind: 'win', winner: 'A' };
    if (rival?.result === 0) return { kind: 'win', winner: 'B' };
    if (host?.result === 1) return { kind: 'win', winner: 'B' };
    if (rival?.result === 1) return { kind: 'win', winner: 'A' };
    return { kind: 'void', reason: 'no_result' };
  }
  if (f.endedAt !== null && f.now - f.endedAt > RESULT_TIMEOUT_MS) return { kind: 'void', reason: 'no_result' };
  if (f.endedAt === null && f.now - f.lastTickAt > DATA_GAP_MS) return { kind: 'void', reason: 'data_gap' };
  return { kind: 'pending' };
};

/** Score-Sprung > 25 % des Gesamtscores in einem Tick. Nur noch Anzeige (Blitz in der Battle-Ansicht), kein Handels-Halt mehr. */
export const isScoreJump = (prevA: number, prevB: number, a: number, b: number): boolean => {
  const total = a + b;
  if (total <= 0) return false;
  const jump = Math.abs(a - b - (prevA - prevB));
  return jump * 4 > total;
};

/** Restzeit aus start_time_ms + duration. */
export const tauS = (startMs: number, durationS: number, nowMs: number): number =>
  Math.max(0, Math.round((startMs + durationS * 1000 - nowMs) / 1000));

