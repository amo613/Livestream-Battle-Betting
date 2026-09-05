// Tracker-Zustandsmaschine gegen echte Aufzeichnungen (data/battles, geschrumpft in ./fixtures).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BattleTick } from "@cbm/domain/types";
import type { Row } from "./fixtures/replay.ts";
import type { BattleState } from "./types.ts";

vi.mock("../adapters/tiktok.ts", () => ({
  roomInfo: vi.fn(),
  battleInfo: vi.fn(),
  userRoom: vi.fn(async () => ({ ok: false, status: "net", data: null, ms: 1 })),
  flvUrl: () => null,
  quoteBigInts: (s: string) => s,
}));
vi.mock("./store.ts", () => ({ appendJsonl: vi.fn(), logEvent: vi.fn() }));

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
    // Ergebnisfenster: Tracker schließt 45 s nach Ende, ein Poll später
    feed({ ...rows[rows.length - 1]!, t: rows[rows.length - 1]!.t + 50_000 });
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
