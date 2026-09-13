// Tracker-Zustandsmaschine gegen echte Aufzeichnungen (data/battles, geschrumpft in ./fixtures).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BattleTick } from "@cbm/domain/types";
import type { Row } from "./fixtures/replay.ts";
import type { BattleState } from "./types.ts";

vi.mock("../adapters/tiktok.ts", () => ({
  roomInfo: vi.fn(),
  battleInfo: vi.fn(),
  userRoom: vi.fn(async () => ({ ok: false, status: "net", data: null, ms: 1 })),
  flvUrl: vi.fn(() => null),
  quoteBigInts: (s: string) => s,
}));
vi.mock("./log.ts", () => ({ logEvent: vi.fn() }));

const tiktok = await import("../adapters/tiktok.ts");
const { createTrack, pollOnce, trackerEvents, rooms } = await import("./tracker.ts");
const { decide } = await import("./resolver.ts");
const { battleInfoOf, hostOf, loadFixture, roomInfoOf } = await import("./fixtures/replay.ts");
const { quoteBigInts } = await vi.importActual<typeof import("../adapters/tiktok.ts")>("../adapters/tiktok.ts");

let row: Row;
const feed = (r: Row) => {
  row = r;
  vi.setSystemTime(r.t);
};
vi.mocked(tiktok.roomInfo).mockImplementation(async () => roomInfoOf(row));
vi.mocked(tiktok.battleInfo).mockImplementation(async () => battleInfoOf(row));

const seen: string[] = [];
const ticks: BattleTick[] = [];
for (const ev of ["detected", "ended", "result_seen", "void", "closed"] as const) trackerEvents.on(ev, (b: BattleState) => seen.push(`${ev}:${b.battleId}`));
trackerEvents.on("tick", (t) => ticks.push(t));

async function replay(rows: Row[], roomId = rows[0]!.roomId) {
  const h = hostOf(rows[0]!);
  const track = createTrack(roomId, h.displayId, h.userId, rows[0]!.userCount ?? 0);
  for (const r of rows) {
    feed(r);
    await pollOnce(track);
  }
  return track;
}

beforeEach(() => {
  vi.useFakeTimers();
  seen.length = 0;
  ticks.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  rooms.clear();
});

describe("tracker", () => {
  it("normales Battle: detected → ended → result_seen → closed, Ticks mit exakten IDs", async () => {
    const rows = loadFixture("normal_result");
    const id = "7681420848466725640";
    const track = await replay(rows);
    // Ergebnisfenster: Tracker schließt 60 s nach Ende (RESULT_TIMEOUT_MS), ein Poll später
    feed({ ...rows[rows.length - 1]!, t: rows[rows.length - 1]!.t + 65_000 });
    await pollOnce(track);

    expect(seen).toEqual([`detected:${id}`, `ended:${id}`, `result_seen:${id}`, `closed:${id}`]);
    const b = track.finished[0]!;
    expect(b.battleId).toBe(id);
    expect(b.closeReason).toBe("result");
    expect(b.result?.[b.hostUserId]?.result).toBe(0); // Host hat gewonnen
    expect(decide(b, b.endedAt!)).toEqual({ kind: "win", winner: "A" });

    expect(ticks.length).toBeGreaterThan(30);
    expect(ticks.every((t) => t.battleId === id && t.source === "selfmade-poll")).toBe(true);
    const first = ticks[0]!;
    const last = ticks[ticks.length - 1]!;
    expect(first.tauS).toBeGreaterThan(last.tauS);
    expect(last.scoreA).toBe(b.result![b.hostUserId]!.score);
    expect(last.scoreB).toBe(b.result![b.rivalUserId!]!.score);
    expect(Object.keys(b.hosts).every((u) => !u.endsWith("000"))).toBe(true);
  });

  it("Übergabe an das nächste Battle im selben Room", async () => {
    const rows = loadFixture("handoff_next_battle");
    const [first, second] = ["7681420440448371464", "7681421834307177224"];
    const track = await replay(rows);
    expect(seen).toContain(`closed:${first}`);
    expect(seen).toContain(`detected:${second}`);
    expect(seen.indexOf(`closed:${first}`)).toBeLessThan(seen.indexOf(`detected:${second}`));
    expect(track.finished[0]!.closeReason).toBe("next_battle");
    expect(track.finished[0]!.result).not.toBeNull();
    expect(track.current?.battleId).toBe(second);
    expect(track.stopped).toBe(false);
  });

  it("Room offline vor Ende (nach transientem room_info-Fehler): void room_offline, kein Ergebnis", async () => {
    const rows = loadFixture("offline_before_end");
    const id = "7681422085356587777";
    const track = await replay(rows);
    expect(seen).toEqual([`detected:${id}`, `void:${id}`, `closed:${id}`]);
    const b = track.finished[0]!;
    expect(b.closeReason).toBe("room_offline");
    expect(b.result).toBeNull();
    expect(b.endTimeMs).toBeNull();
    expect(track.stopReason).toBe("offline");
    expect(decide(b, b.endedAt!)).toEqual({ kind: "void", reason: "room_offline" });
    // der Fehler-Poll hat den Tracker nicht gestoppt und keinen Tick verloren (alte Scores bleiben)
    expect(ticks.length).toBe(rows.length - 1);
  });

  it("dasselbe Battle aus dem Gegner-Room wird übersprungen", async () => {
    const rows = loadFixture("normal_result");
    const owner = await replay(rows.slice(0, 2));
    const rivalRoom = "9999999999999999999";
    const rival = createTrack(rivalRoom, "rival", String(rows[0]!.linkMic.rival_anchor_id), 1);
    feed(rows[2]!);
    await pollOnce(rival);
    expect(rival.stopped).toBe(true);
    expect(rival.stopReason).toBe("duplicate_battle");
    expect(owner.current?.battleId).toBe("7681420848466725640");
  });
});

describe("quoteBigInts", () => {
  it("int64-IDs überleben JSON.parse als Strings", () => {
    const raw = '{"battle_id":7681420848466725640,"user_id":236230856242200576,"score":12,"ratio":1.5,"s":"x7681420848466725640"}';
    const j = JSON.parse(quoteBigInts(raw));
    expect(j.battle_id).toBe("7681420848466725640");
    expect(j.user_id).toBe("236230856242200576");
    expect(j.score).toBe(12);
    expect(j.ratio).toBe(1.5);
    expect(j.s).toBe("x7681420848466725640");
  });
});

// ---- Ende-Regeln (06.09.2026): Uhr, verschwundenes Battle, 60-s-Ergebnisfenster, Timing bleibt, Offline-Code
describe("tracker: Ende per Uhr, per Verschwinden, Ergebnisfenster", () => {
  const rows = loadFixture("normal_result");
  const id = "7681420848466725640";
  const live = rows.slice(0, 40); // laufendes Battle, Scores bewegen sich
  const lastLive = live[live.length - 1]!;
  const start = lastLive.battleInfo.battle_settings.start_time_ms as number;
  /** Poll-Zeile, in der TikTok für den Room gar kein Battle mehr meldet (battle/info leer, kein link_mic), Room aber live. */
  const goneRow = (t: number): Row => ({ ...lastLive, t, linkMic: null, battleInfo: {} });
  /** Poll-Zeile, in der TikTok dasselbe Battle mit eingefrorenen Scores und Status 1 weiter meldet. */
  const frozenRow = (t: number): Row => ({ ...lastLive, t });

  it("Battle verschwindet bei TikTok: nach 30 s beendet (gone) und sofort geschlossen, Room wird nach 45 s Leerlauf frei", async () => {
    const track = await replay(live);
    expect(track.current?.battleId).toBe(id);
    const t0 = lastLive.t;
    for (let dt = 2_000; dt <= 28_000; dt += 2_000) {
      feed(goneRow(t0 + dt));
      await pollOnce(track);
    }
    expect(track.current?.endedAt).toBeNull(); // 28 s: noch nicht
    expect(track.current?.durationS).toBe(301); // Timing bleibt trotz leerem battle/info
    feed(goneRow(t0 + 32_000));
    await pollOnce(track);
    expect(seen.slice(-2)).toEqual([`ended:${id}`, `closed:${id}`]);
    const b = track.finished[track.finished.length - 1]!;
    expect(b.endReason).toBe("gone");
    expect(b.closeReason).toBe("gone");
    expect(decide(b, t0 + 32_000)).toEqual({ kind: "void", reason: "data_gap" });
    expect(track.current).toBeNull();
    // Leerlauf: 45 s ohne Battle ⇒ Tracker gibt den Room frei
    feed(goneRow(t0 + 32_000 + 44_000));
    await pollOnce(track);
    expect(track.stopped).toBe(false);
    feed(goneRow(t0 + 32_000 + 46_000));
    await pollOnce(track);
    expect(track.stopped).toBe(true);
    expect(track.stopReason).toBe("idle");
  });

  it("Uhr läuft ab, TikTok meldet weiter Status 1 mit eingefrorenen Scores: Ende per Uhr, nach 60 s ohne Ergebnis geschlossen ⇒ no_result", async () => {
    const track = await replay(live);
    const over = start + 301_000 + 10_000; // start + duration + Toleranz
    feed(frozenRow(over - 2_000));
    await pollOnce(track);
    expect(track.current?.endedAt).toBeNull();
    feed(frozenRow(over));
    await pollOnce(track);
    expect(track.current?.endedAt).toBe(over);
    expect(track.current?.endReason).toBe("clock");
    feed(frozenRow(over + 59_000));
    await pollOnce(track);
    expect(track.current?.battleId).toBe(id); // Ergebnisfenster 60 s, nicht 45
    feed(frozenRow(over + 61_000));
    await pollOnce(track);
    expect(track.current).toBeNull();
    const b = track.finished[track.finished.length - 1]!;
    expect(b.closeReason).toBe("clock");
    expect(decide(b, over + 61_000)).toEqual({ kind: "void", reason: "no_result" });
  });

  it("Ergebnis kommt 50 s nach dem Ende: wird noch gewertet (vorher: bei 45 s geschlossen ⇒ Void)", async () => {
    const endedIdx = rows.findIndex((r) => r.battleInfo.battle_settings.status === 3);
    const endRow = rows[endedIdx]!;
    const noResult = (t: number): Row => ({ ...endRow, t, battleInfo: { ...endRow.battleInfo, battle_result: null } });
    const track = await replay([...rows.slice(0, endedIdx), noResult(endRow.t)]);
    const tEnd = track.current!.endedAt!;
    expect(tEnd).toBe(endRow.t);
    feed(noResult(tEnd + 48_000));
    await pollOnce(track);
    expect(track.current?.battleId).toBe(id);
    feed({ ...endRow, t: tEnd + 50_000 });
    await pollOnce(track);
    expect(seen).toContain(`result_seen:${id}`);
    feed({ ...endRow, t: tEnd + 62_000 });
    await pollOnce(track);
    const b = track.finished[track.finished.length - 1]!;
    expect(b.closeReason).toBe("end_time"); // Ende kam per end_time_ms, das Ergebnis danach
    expect(b.result).not.toBeNull();
    expect(decide(b, tEnd + 62_000)).toEqual({ kind: "win", winner: "A" });
  });

  it("Unerreichbar ist eine Zeitspanne: 3 s Fehler im 250-ms-Takt voiden nicht, 12 s am Stück schon", async () => {
    const rows = loadFixture("normal_result");
    const h = hostOf(rows[0]!);
    const track = createTrack(rows[0]!.roomId, h.displayId, h.userId, rows[0]!.userCount ?? 0);
    for (const r of rows.slice(0, 20)) {
      feed(r);
      await pollOnce(track);
    }
    expect(track.current).not.toBeNull();
    const id = track.current!.battleId;
    const fail = { ok: false as const, status: "net", data: null, ms: 1, error: "net" };
    vi.mocked(tiktok.roomInfo).mockResolvedValue(fail);
    vi.mocked(tiktok.battleInfo).mockResolvedValue(fail);
    const t0 = rows[19]!.t;
    let stoppedAfter3s: boolean;
    let voidsAfter3s: number;
    try {
      // 12 Polls im 250-ms-Takt = 3 s Fehler: früher wäre der Markt nach 6 Polls gevoidet worden
      for (let i = 1; i <= 12; i++) {
        vi.setSystemTime(t0 + i * 250);
        await pollOnce(track);
      }
      stoppedAfter3s = track.stopped;
      voidsAfter3s = seen.filter((s) => s === `void:${id}`).length;
      // 12 s am Stück ⇒ unerreichbar, Void
      vi.setSystemTime(t0 + 12_250);
      await pollOnce(track);
    } finally {
      vi.mocked(tiktok.roomInfo).mockImplementation(async () => roomInfoOf(row));
      vi.mocked(tiktok.battleInfo).mockImplementation(async () => battleInfoOf(row));
    }
    expect(stoppedAfter3s).toBe(false);
    expect(voidsAfter3s).toBe(0);
    expect(track.stopped).toBe(true);
    expect(track.stopReason).toBe("unreachable");
    expect(seen).toContain(`void:${id}`);
  });

  it("room/info mit Fehlercode 4003110 ⇒ offline, Void room_offline", async () => {
    const track = await replay(live);
    feed({ ...lastLive, t: lastLive.t + 2_000, roomInfoError: "api_4003110", battleInfo: {} });
    await pollOnce(track);
    expect(track.stopped).toBe(true);
    expect(track.stopReason).toBe("offline");
    const b = track.finished[track.finished.length - 1]!;
    expect(b.closeReason).toBe("room_offline");
    expect(decide(b, lastLive.t + 2_000)).toEqual({ kind: "void", reason: "room_offline" });
  });

  it("Stream-URL bleibt die erste des Battles: TikTok signiert je Poll neu, jede neue Zeichenkette ließe den Player im Browser neu starten", async () => {
    let polls = 0;
    vi.mocked(tiktok.flvUrl).mockImplementation((su: any) => su?.flv_pull_url?.HD1 ?? null);
    vi.mocked(tiktok.roomInfo).mockImplementation(async () => {
      const r = roomInfoOf(row);
      if (r.ok) r.data.stream_url = { flv_pull_url: { HD1: `https://cdn/stage/stream_hd.flv?expire=1&sig=${++polls}` } };
      return r;
    });
    const ended: BattleState[] = [];
    const grab = (b: BattleState) => ended.push(b);
    trackerEvents.on("ended", grab);
    try {
      await replay(loadFixture("normal_result"));
    } finally {
      trackerEvents.off("ended", grab);
      vi.mocked(tiktok.roomInfo).mockImplementation(async () => roomInfoOf(row));
      vi.mocked(tiktok.flvUrl).mockImplementation(() => null);
    }
    expect(polls).toBeGreaterThan(1);
    expect(ended[0]!.streamUrl).toBe("https://cdn/stage/stream_hd.flv?expire=1&sig=1");
  });
});
