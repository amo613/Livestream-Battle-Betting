// Tracker: pollt pro Room alle 2 s room/info + battle/info, führt den Battle-Zustand, schreibt
// JSONL-Snapshots und gibt typisierte Records (BattleTick, Lebenszyklus-Events) über `trackerEvents` aus.
import { EventEmitter } from "node:events";
import { env } from "@cbm/domain/env";
import type { BattleTick } from "@cbm/domain/types";
import { battleInfo, flvUrl, roomInfo, userRoom } from "../adapters/tiktok.ts";
import { logEvent } from "./log.ts";
import * as metrics from "./metrics.ts";
import { tickOf } from "./resolver.ts";
import type { BattleState, HostInfo, ResultEntry } from "./types.ts";

export const POLL_MS = env.POLL_MS;
const AFTER_END_MS = 45000; // nach Battle-Ende noch so lange pollen (Result-Fenster, nächstes Battle)
const IDLE_MS = 90000; // Room ohne Battle -> Tracker freigeben
const MAX_HISTORY = 400;

export type TrackerVoid = "room_offline" | "unreachable" | "non_1v1";
export type TrackerEvents = {
  detected: [BattleState];
  tick: [BattleTick, BattleState];
  ended: [BattleState];
  result_seen: [BattleState];
  void: [BattleState, TrackerVoid];
  closed: [BattleState];
};
export const trackerEvents = new EventEmitter<TrackerEvents>();

export interface RoomTrack {
  roomId: string;
  hostDisplayId: string;
  hostUserId: string;
  startedAt: number;
  current: BattleState | null;
  finished: BattleState[];
  idleSince: number | null;
  consecutiveErrors: number;
  stopped: boolean;
  stopReason: string | null;
  viewers: number;
  lastFinalizedId: string | null;
}

export const rooms = new Map<string, RoomTrack>();
export const finishedBattles: BattleState[] = [];
const battleOwner = new Map<string, string>(); // battleId -> roomId, das es aufzeichnet
const rivalRoomCache = new Map<string, string | null>();

export function activeBattles(): BattleState[] {
  return [...rooms.values()].filter((r) => r.current).map((r) => r.current!);
}

function emptyBattle(roomId: string, battleId: string, host: RoomTrack): BattleState {
  return {
    battleId,
    roomId,
    hostUserId: host.hostUserId,
    hostDisplayId: host.hostDisplayId,
    rivalUserId: null,
    hosts: {},
    scores: {},
    viewers: host.viewers,
    status: null,
    finished: null,
    battleType: null,
    startTimeMs: null,
    durationS: null,
    extraDurationS: null,
    endTimeMs: null,
    result: null,
    resultFirstSeenAt: null,
    resultGoneAt: null,
    endedAt: null,
    endReason: null,
    closeReason: null,
    detectedAt: Date.now(),
    lastPollAt: 0,
    lastScoreAt: 0,
    polls: 0,
    pollErrors: 0,
    durationChanges: 0,
    streamUrl: null,
    events: [],
    sources: { poll: "selfmade-poll" },
    history: [],
    raw: { linkMic: null, battleInfo: null },
  };
}

function ev(b: BattleState, type: string, detail?: Record<string, unknown>) {
  b.events.push({ t: Date.now(), type, detail });
  logEvent(type, { battleId: b.battleId, roomId: b.roomId, host: b.hostDisplayId, ...(detail || {}) });
}

function parseResult(br: any): Record<string, ResultEntry> | null {
  if (!br || typeof br !== "object" || !Object.keys(br).length) return null;
  const out: Record<string, ResultEntry> = {};
  for (const [uid, r] of Object.entries<any>(br)) out[uid] = { result: r.result, score: r.score, diamondScore: r.diamond_score };
  return out;
}

// Gegner-Room (Handle -> room_id) und dessen Stream-URL, einmal pro Battle
async function resolveRivalRoom(b: BattleState) {
  const rival = b.rivalUserId ? b.hosts[b.rivalUserId] : null;
  if (!rival) return;
  if (!rival.roomId) {
    if (rivalRoomCache.has(rival.displayId)) rival.roomId = rivalRoomCache.get(rival.displayId)!;
    else {
      const r = await userRoom(rival.displayId);
      rival.roomId = r.ok ? r.data!.roomId : null;
      rivalRoomCache.set(rival.displayId, rival.roomId);
    }
  }
  if (rival.roomId && !rival.streamUrl) {
    const ri = await roomInfo(rival.roomId);
    if (ri.ok) rival.streamUrl = flvUrl(ri.data?.stream_url);
  }
}

function finalize(track: RoomTrack, b: BattleState, reason: string) {
  if (!b.endedAt) {
    b.endedAt = Date.now();
    b.endReason = reason;
  }
  b.closeReason = reason;
  ev(b, "battle_closed", { reason, endReason: b.endReason, result: b.result, scores: b.scores, polls: b.polls });
  track.finished.push(b);
  track.lastFinalizedId = b.battleId;
  finishedBattles.unshift(b);
  if (finishedBattles.length > 200) finishedBattles.pop();
  track.current = null;
  track.idleSince = Date.now();
  trackerEvents.emit("closed", b);
}

async function poll(track: RoomTrack) {
  const t = Date.now();
  const [ri, bi] = await Promise.all([roomInfo(track.roomId), battleInfo(track.roomId)]);
  const b = track.current;

  if (!ri.ok && !bi.ok) {
    track.consecutiveErrors++;
    if (b) b.pollErrors++;
    if (track.consecutiveErrors >= 6) {
      if (b) {
        ev(b, "room_unreachable", { errors: track.consecutiveErrors, lastError: ri.error });
        trackerEvents.emit("void", b, "unreachable");
        finalize(track, b, "room_unreachable");
      }
      track.stopped = true;
      track.stopReason = "unreachable";
    }
    return;
  }
  track.consecutiveErrors = 0;

  const room = ri.data;
  if (room && room.status === 4) {
    if (b) {
      ev(b, "room_offline", { status: 4 });
      trackerEvents.emit("void", b, "room_offline");
      finalize(track, b, "room_offline");
    }
    track.stopped = true;
    track.stopReason = "offline";
    return;
  }
  if (room?.user_count != null) track.viewers = room.user_count;

  const lm = room?.link_mic || null;
  const lbs = lm?.battle_settings || {};
  const bd = bi.ok ? bi.data : null;
  const bs = bd?.battle_settings || {};
  const battleId = bd?.battle_id_str || (bs.battle_id ? String(bs.battle_id) : lbs.battle_id ? String(lbs.battle_id) : null);
  const scoresArr: { score: number; user_id: number | string }[] = lm?.battle_scores || [];
  const hasBattle =
    !!battleId && battleId !== "0" && battleId !== track.lastFinalizedId && (scoresArr.length >= 2 || !!bs.start_time_ms);
  // room/info link_mic.battle_settings kann dem battle/info-Stand hinterherhängen
  const lbsMatches = !lbs.battle_id || String(lbs.battle_id) === battleId;

  let cur = track.current;

  // Neues Battle im selben Room
  if (hasBattle && battleId && (!cur || cur.battleId !== battleId)) {
    // Dasselbe Battle wird bereits über den Room des Gegners aufgezeichnet -> diesen Tracker freigeben
    const owner = battleOwner.get(battleId);
    if (owner && owner !== track.roomId && rooms.has(owner)) {
      if (cur) finalize(track, cur, cur.endedAt ? "next_battle" : "replaced_by_next_battle");
      track.stopped = true;
      track.stopReason = "duplicate_battle";
      logEvent("duplicate_battle_skipped", { roomId: track.roomId, host: track.hostDisplayId, battleId, ownerRoom: owner });
      return;
    }
    battleOwner.set(battleId, track.roomId);
    if (cur) finalize(track, cur, cur.endedAt ? "next_battle" : "replaced_by_next_battle");
    cur = emptyBattle(track.roomId, battleId, track);
    track.current = cur;
    track.idleSince = null;
    applyAnchors(cur, track, bd, lm, bs);
    cur.durationS = bs.duration ?? lbs.duration ?? null;
    cur.startTimeMs = bs.start_time_ms ?? lbs.start_time_ms ?? null;
    ev(cur, "battle_detected", {
      hosts: Object.values(cur.hosts).map((h) => h.displayId),
      battleType: cur.battleType,
      durationS: cur.durationS,
      startTimeMs: cur.startTimeMs,
    });
    trackerEvents.emit("detected", cur);
    if (cur.battleType != null && cur.battleType !== 1) {
      ev(cur, "non_1v1_battle", { battleType: cur.battleType, anchors: Object.keys(cur.hosts).length });
      trackerEvents.emit("void", cur, "non_1v1");
    }
    void resolveRivalRoom(cur);
  }

  if (!cur) {
    if (!track.idleSince) track.idleSince = t;
    if (t - track.idleSince > IDLE_MS) {
      track.stopped = true;
      track.stopReason = "idle";
    }
    return;
  }

  cur.polls++;
  cur.lastPollAt = t;
  if (Object.keys(cur.hosts).length < 2 || cur.battleType == null) applyAnchors(cur, track, bd, lm, bs);
  cur.viewers = track.viewers;
  if (room?.stream_url) cur.streamUrl = flvUrl(room.stream_url);
  cur.raw = { linkMic: lm, battleInfo: bd };

  // Scores (nur wenn room/info schon dasselbe Battle zeigt)
  // ponytail: bei room_info-Fehler (api_4003110) kein Score in diesem Poll; Fallback auf battle_info armies.hostScore, falls Lücken > 1 Poll auffallen
  const scores: Record<string, number> = {};
  if (lbsMatches) for (const s of scoresArr) scores[String(s.user_id)] = s.score;
  if (Object.keys(scores).length) {
    cur.scores = scores;
    cur.lastScoreAt = t;
    cur.history.push({ t, scores });
    if (cur.history.length > MAX_HISTORY) cur.history.shift();
  }

  // Settings / Timing
  const prevDuration = cur.durationS;
  const newDuration = bs.duration ?? lbs.duration ?? null;
  if (prevDuration != null && newDuration != null && newDuration !== prevDuration) {
    cur.durationChanges++;
    ev(cur, "duration_changed", { from: prevDuration, to: newDuration });
  }
  cur.durationS = newDuration;
  cur.startTimeMs = bs.start_time_ms ?? lbs.start_time_ms ?? cur.startTimeMs;
  cur.extraDurationS = bs.extra_duration_second ?? null;
  const prevStatus = cur.status;
  cur.status = bs.status ?? null;
  if (prevStatus !== null && cur.status !== null && prevStatus !== cur.status) ev(cur, "status_changed", { from: prevStatus, to: cur.status });
  cur.finished = lbsMatches ? (lbs.finished ?? null) : cur.finished;
  const prevEnd = cur.endTimeMs;
  cur.endTimeMs = bs.end_time_ms ? Number(bs.end_time_ms) : null;
  if (!prevEnd && cur.endTimeMs) ev(cur, "end_time_set", { endTimeMs: cur.endTimeMs });

  // Ergebnis
  const res = parseResult(bd?.battle_result);
  if (res && !cur.resultFirstSeenAt) {
    cur.resultFirstSeenAt = t;
    cur.result = res;
    ev(cur, "result_seen", { result: res, sinceEndMs: cur.endTimeMs ? t - cur.endTimeMs : null });
  } else if (res) {
    cur.result = res;
  } else if (!res && cur.resultFirstSeenAt && !cur.resultGoneAt) {
    cur.resultGoneAt = t;
    ev(cur, "result_gone", { visibleMs: t - cur.resultFirstSeenAt });
  }

  // Ende erkennen
  const endedNow = (cur.status != null && cur.status >= 2) || !!cur.endTimeMs || (lbsMatches && cur.finished === 1) || !!res;
  if (endedNow && !cur.endedAt) {
    cur.endedAt = t;
    cur.endReason = res ? "result" : cur.endTimeMs ? "end_time" : cur.status != null && cur.status >= 2 ? `status_${cur.status}` : "finished_flag";
    ev(cur, "battle_ended", { reason: cur.endReason, scores: cur.scores, status: cur.status });
    trackerEvents.emit("ended", cur);
  }
  if (res && cur.resultFirstSeenAt === t) trackerEvents.emit("result_seen", cur);

  const tick = tickOf(cur, t);
  if (tick) trackerEvents.emit("tick", tick, cur);

  if (cur.endedAt && t - cur.endedAt > AFTER_END_MS) {
    finalize(track, cur, cur.endReason || "ended");
  }
}

/**
 * Hosts, Gegner und Battle-Typ aus battle/info übernehmen. Läuft bei der Erkennung und erneut, solange
 * die Erkennung ohne battle/info auskommen musste (Review 05.09.2026: sonst blieb ein Battle für immer
 * ohne Gegner und Typ, bekam nie einen Markt und ein 2v2 wurde nie als non_1v1 erkannt).
 */
function applyAnchors(cur: BattleState, track: RoomTrack, bd: any, lm: any, bs: any) {
  for (const [uid, a] of Object.entries<any>(bd?.anchors_info || {})) {
    if (cur.hosts[uid]) continue;
    const u = a.user || {};
    cur.hosts[uid] = {
      userId: uid,
      displayId: u.display_id || "",
      nickname: u.nick_name || "",
      roomId: u.room_id && String(u.room_id) !== "0" ? String(u.room_id) : uid === track.hostUserId ? track.roomId : null,
      avatar: u.avatar_thumb?.url_list?.[0] || null,
      streamUrl: null,
    } satisfies HostInfo;
  }
  cur.rivalUserId ??= lm?.rival_anchor_id ? String(lm.rival_anchor_id) : Object.keys(cur.hosts).find((u) => u !== track.hostUserId) || null;
  cur.battleType ??= bs.battle_type ?? null;
}

/** Ein Poll-Durchlauf (für Tests direkt aufrufbar). */
export const pollOnce = poll;

async function loop(track: RoomTrack) {
  while (!track.stopped) {
    const t0 = Date.now();
    try {
      await poll(track);
    } catch (e: any) {
      console.error("tracker error", track.hostDisplayId, e?.message || e);
      metrics.inc("tracker_exceptions");
    }
    const wait = Math.max(200, POLL_MS - (Date.now() - t0));
    await new Promise((r) => setTimeout(r, wait));
  }
  if (track.current) finalize(track, track.current, track.stopReason || "stopped");
  logEvent("tracker_stopped", { roomId: track.roomId, host: track.hostDisplayId, reason: track.stopReason, battles: track.finished.length });
  rooms.delete(track.roomId);
}

/** Registriert einen Tracker ohne Poll-Schleife (Tests treiben ihn mit pollOnce). */
export function createTrack(roomId: string, hostDisplayId: string, hostUserId: string, viewers: number): RoomTrack {
  const track: RoomTrack = {
    roomId,
    hostDisplayId,
    hostUserId,
    startedAt: Date.now(),
    current: null,
    finished: [],
    idleSince: null,
    consecutiveErrors: 0,
    stopped: false,
    stopReason: null,
    viewers,
    lastFinalizedId: null,
  };
  rooms.set(roomId, track);
  return track;
}

export function startTracking(roomId: string, hostDisplayId: string, hostUserId: string, viewers: number): RoomTrack | null {
  if (rooms.has(roomId)) return rooms.get(roomId)!;
  const track = createTrack(roomId, hostDisplayId, hostUserId, viewers);
  logEvent("tracker_started", { roomId, host: hostDisplayId, viewers });
  void loop(track);
  return track;
}

export function stopAll() {
  for (const t of rooms.values()) {
    t.stopped = true;
    t.stopReason = "shutdown";
  }
}
