// Übersetzt Tracker-Zustand in Domänen-Records (BattleTick, BattleSummary) und entscheidet mit den
// Domänenregeln über Auflösung/Void. Seite A = Host des getrackten Rooms, Seite B = Gegner.
import type { BattleFacts, Settlement } from "@cbm/domain/rules/market";
import { settle, tauS as tauOf } from "@cbm/domain/rules/market";
import type { BattleStatus, BattleSummary, BattleTick, Creator } from "@cbm/domain/types";
import type { BattleState } from "./types.ts";

const otherKey = (b: BattleState) => Object.keys(b.scores).find((u) => u !== b.hostUserId) ?? null;

export const rivalIdOf = (b: BattleState): string | null => b.rivalUserId ?? otherKey(b);

/** Scores der Seiten A/B. Liegt ein battle_result vor, sind dessen Scores maßgeblich (battle_scores hängen hinterher). */
export const scoresOf = (b: BattleState): { a: number; b: number } => {
  const rival = rivalIdOf(b);
  const host = b.result?.[b.hostUserId];
  const riv = rival ? b.result?.[rival] : undefined;
  if (host && riv) return { a: host.score, b: riv.score };
  return { a: b.scores[b.hostUserId] ?? 0, b: rival ? (b.scores[rival] ?? 0) : 0 };
};

const totalDurationS = (b: BattleState) => (b.durationS ?? 0) + (b.extraDurationS ?? 0);

export const tauOfState = (b: BattleState, now: number): number | null =>
  b.startTimeMs && b.durationS ? tauOf(b.startTimeMs, totalDurationS(b), now) : null;

/** Tick nur, wenn Timing und Scores bekannt sind. */
export const tickOf = (b: BattleState, t: number): BattleTick | null => {
  const tau = tauOfState(b, t);
  if (tau === null || !Object.keys(b.scores).length) return null;
  const s = scoresOf(b);
  return { battleId: b.battleId, t, scoreA: s.a, scoreB: s.b, tauS: tau, durationS: totalDurationS(b), status: b.status, source: "selfmade-poll" };
};

export const creatorOf = (b: BattleState, userId: string | null): Creator => {
  const h = userId ? b.hosts[userId] : undefined;
  if (h) return { userId: h.userId, displayId: h.displayId, nickname: h.nickname, avatar: h.avatar };
  const isHost = userId === b.hostUserId;
  return { userId: userId ?? "", displayId: isHost ? b.hostDisplayId : "", nickname: "", avatar: null };
};

const anchorsOf = (b: BattleState) => Object.keys(b.hosts).length;

export const openFacts = (b: BattleState, now: number): BattleFacts => ({
  battleType: b.battleType,
  anchors: anchorsOf(b),
  tauS: tauOfState(b, now) ?? 0,
  running: !b.endedAt && Object.keys(b.scores).length > 0,
});

/** Auflösungsentscheidung aus den Oracle-Fakten (Domänenregel `settle`). */
export const decide = (b: BattleState, now: number): Settlement => {
  const s = scoresOf(b);
  return settle({
    result: b.result,
    hostUserId: b.hostUserId,
    rivalUserId: rivalIdOf(b),
    endedAt: b.endedAt,
    now,
    lastTickAt: b.lastScoreAt || b.detectedAt,
    closeReason: b.closeReason,
    roomOffline: b.closeReason === "room_offline" || b.closeReason === "room_unreachable",
    // ponytail: CUT_SHORT (action 6) sieht nur der TikTok-Push-Socket, nicht das Polling; Upgrade-Pfad: Euler-Reserve anschließen.
    cutShort: false,
    battleType: b.battleType,
    anchors: anchorsOf(b),
    scoreA: s.a,
    scoreB: s.b,
  });
};

export const statusOf = (b: BattleState, settlement: Settlement): BattleStatus =>
  settlement.kind === "win" ? "resolved" : settlement.kind === "void" ? "void" : b.endedAt ? "ended" : "running";

export const summaryOf = (b: BattleState, settlement: Settlement): BattleSummary => {
  const rival = rivalIdOf(b);
  const s = scoresOf(b);
  return {
    battleId: b.battleId,
    roomId: b.roomId,
    creatorA: creatorOf(b, b.hostUserId),
    creatorB: creatorOf(b, rival),
    rivalRoomId: rival ? (b.hosts[rival]?.roomId ?? null) : null,
    startMs: b.startTimeMs,
    durationS: totalDurationS(b),
    endMs: b.endTimeMs,
    scoreA: s.a,
    scoreB: s.b,
    viewers: b.viewers,
    status: statusOf(b, settlement),
    winner: settlement.kind === "win" ? settlement.winner : null,
    voidReason: settlement.kind === "void" ? settlement.reason : null,
    battleType: b.battleType,
    streamUrlA: b.streamUrl,
    streamUrlB: rival ? (b.hosts[rival]?.streamUrl ?? null) : null,
    detectedAt: b.detectedAt,
    regions: b.regions,
    history: b.history.map((h) => ({ t: h.t, a: h.scores[b.hostUserId] ?? 0, b: rival ? (h.scores[rival] ?? 0) : 0 })),
  };
};
