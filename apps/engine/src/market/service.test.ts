// Market-Service end-to-end gegen echte Fixtures: Tracker → Service → aufzeichnender Keeper + Fake-DB.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BattleSummary, TickPayload, VoidReason } from "@cbm/domain/types";
import type { Keeper } from "../keeper/types.ts";
import type { Row } from "../oracle/fixtures/replay.ts";

vi.mock("../adapters/tiktok.ts", () => ({
  roomInfo: vi.fn(),
  battleInfo: vi.fn(),
  userRoom: vi.fn(async () => ({ ok: false, status: "net", data: null, ms: 1 })),
  flvUrl: () => null,
}));
vi.mock("../oracle/log.ts", () => ({ logEvent: vi.fn() }));

const tiktok = await import("../adapters/tiktok.ts");
const { createTrack, pollOnce, rooms } = await import("../oracle/tracker.ts");
const { startMarketService } = await import("./service.ts");
const { battleInfoOf, hostOf, loadFixture, roomInfoOf } = await import("../oracle/fixtures/replay.ts");

let row: Row;
vi.mocked(tiktok.roomInfo).mockImplementation(async () => roomInfoOf(row));
vi.mocked(tiktok.battleInfo).mockImplementation(async () => battleInfoOf(row));

class RecordingKeeper implements Keeper {
  calls: { name: string; args: unknown[] }[] = [];
  private rec = (name: string, ...args: unknown[]) => void this.calls.push({ name, args });
  async fetchMarkets() {
    return [];
  }
  async openMarket(battle: BattleSummary, p0Bps: number, l0: bigint) {
    this.rec("openMarket", battle, p0Bps, l0);
    return `pk-${battle.battleId}`;
  }
  async postTick(battleId: string, tick: TickPayload) {
    this.rec("postTick", battleId, tick);
  }
  async suspend(battleId: string) {
    this.rec("suspend", battleId);
  }
  async resume(battleId: string) {
    this.rec("resume", battleId);
  }
  async resolve(battleId: string, winner: "A" | "B", scoreA: number, scoreB: number, endMs: number) {
    this.rec("resolve", battleId, winner, scoreA, scoreB, endMs);
    return { kind: "resolved" as const, signature: `sig-${battleId}` };
  }
  async voidMarket(battleId: string, reason: VoidReason) {
    this.rec("voidMarket", battleId, reason);
    return "sig-void";
  }
  async crankClaims(battleId: string) {
    this.rec("crankClaims", battleId);
  }
  names = () => this.calls.map((c) => c.name);
  of = (name: string) => this.calls.filter((c) => c.name === name);
}

const fakeDb = () => ({
  creator: vi.fn(async () => undefined),
  battle: vi.fn(async () => undefined),
  tick: vi.fn(async () => undefined),
  forget: vi.fn(),
  market: vi.fn(async () => undefined),
  event: vi.fn(async () => undefined),
  ratings: vi.fn(async (ids: string[]) => ids.map(() => 1500)),
  updateRatings: vi.fn(async () => undefined),
  prune: vi.fn(async () => undefined),
  close: vi.fn(async () => undefined),
});

async function replay(rows: Row[]) {
  const h = hostOf(rows[0]!);
  const track = createTrack(rows[0]!.roomId, h.displayId, h.userId, rows[0]!.userCount ?? 0);
  for (const r of rows) {
    row = r;
    vi.setSystemTime(r.t);
    await pollOnce(track);
    await vi.advanceTimersByTimeAsync(0); // Keeper-/DB-Promises abarbeiten
  }
  return track;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  rooms.clear();
});

describe("market service", () => {
  it("öffnet bei τ ≥ 90 mit Elo-Prior, postet Ticks, löst mit dem TikTok-Ergebnis auf und aktualisiert Elo", async () => {
    const keeper = new RecordingKeeper();
    const db = fakeDb();
    const svc = startMarketService({ keeper, db, l0: 1_000_000_000n });
    const pushed: string[] = [];
    svc.events.on("market", (m) => pushed.push(m.status));
    const removed: string[] = [];
    svc.events.on("removed", (id) => removed.push(id));

    const rows = loadFixture("normal_result");
    const id = "7681420848466725640";
    const track = await replay(rows);

    const open = keeper.of("openMarket")[0]!;
    expect((open.args[0] as BattleSummary).battleId).toBe(id);
    expect(open.args[1]).toBe(5000); // beide 1500 ⇒ p0 = 0,5
    expect(open.args[2]).toBe(1_000_000_000n);
    expect(db.ratings).toHaveBeenCalledWith([track.finished[0]!.hostUserId, track.finished[0]!.rivalUserId]);

    const ticks = keeper.of("postTick");
    expect(ticks.length).toBeGreaterThan(5);
    expect(ticks.length).toBeLessThan(rows.length); // Throttle greift
    const firstTick = ticks[0]!.args[1] as TickPayload;
    expect(firstTick.tickId).toBe(1n);
    expect(firstTick.pModelBps).toBeGreaterThanOrEqual(100);
    // τ < 8 am Ende ⇒ suspend
    expect(keeper.names()).toContain("suspend");

    // Ergebnis kommt erst ~20 s nach Ende, bis dahin pending; danach resolve + crank, einmal
    const b = track.current ?? track.finished[0]!;
    const res = keeper.of("resolve");
    expect(res).toHaveLength(1);
    expect(res[0]!.args).toEqual([id, "A", b.result![b.hostUserId]!.score, b.result![b.rivalUserId!]!.score, b.endTimeMs]);
    expect(keeper.of("crankClaims")).toHaveLength(1);
    expect(keeper.names().indexOf("resolve")).toBeGreaterThan(keeper.names().lastIndexOf("postTick"));
    expect(db.updateRatings).toHaveBeenCalledTimes(1);
    const [ra, rb] = db.updateRatings.mock.calls[0] as unknown as [{ rating: number; won: boolean }, { rating: number; won: boolean }];
    expect(ra.won).toBe(true);
    expect(ra.rating).toBeGreaterThan(1500);
    expect(rb.rating).toBeLessThan(1500);
    expect(db.market).toHaveBeenLastCalledWith(expect.objectContaining({ battleId: id, status: "resolved", winner: "A", resolvedTx: `sig-${id}` }));
    expect(db.tick.mock.calls.length).toBeGreaterThan(5);
    expect(pushed).toContain("open");
    expect(pushed).toContain("suspended");
    expect(pushed[pushed.length - 1]).toBe("resolved");
    // die Aufzeichnung enthält den Tracker-Abschluss 45 s nach Ende ⇒ Battle ist aus dem Snapshot entfernt
    expect(removed).toEqual([id]);
    expect(svc.summaries()).toHaveLength(0);
    expect(svc.markets()).toHaveLength(0);
    svc.stop();
  });

  it("Room offline vor Ende ⇒ voidMarket(room_offline), keine Elo-Änderung", async () => {
    const keeper = new RecordingKeeper();
    const db = fakeDb();
    const svc = startMarketService({ keeper, db, l0: 1_000_000_000n });
    const rows = loadFixture("offline_before_end");
    const id = "7681422085356587777";
    await replay(rows);
    expect(keeper.of("openMarket")).toHaveLength(1);
    expect(keeper.of("voidMarket")[0]!.args).toEqual([id, "room_offline"]);
    expect(keeper.of("resolve")).toHaveLength(0);
    expect(db.updateRatings).not.toHaveBeenCalled();
    expect(db.battle).toHaveBeenLastCalledWith(expect.objectContaining({ battleId: id, status: "void", voidReason: "room_offline" }));
    expect(svc.summaries()).toHaveLength(0); // geschlossen + entschieden ⇒ entfernt
    svc.stop();
  });

  it("Übergabe: spät erkanntes erstes Battle (τ < 90) bekommt keinen Markt, wird aber aufgelöst; zweites öffnet", async () => {
    const keeper = new RecordingKeeper();
    const db = fakeDb();
    const svc = startMarketService({ keeper, db, l0: 1_000_000_000n });
    await replay(loadFixture("handoff_next_battle"));
    expect(keeper.of("openMarket").map((c) => (c.args[0] as BattleSummary).battleId)).toEqual(["7681421834307177224"]);
    expect(keeper.of("resolve")).toHaveLength(0);
    expect(db.battle).toHaveBeenCalledWith(expect.objectContaining({ battleId: "7681420440448371464", status: "resolved", winner: "B" })); // Host hat verloren
    expect(svc.summaries().map((s) => s.battleId)).toEqual(["7681421834307177224"]); // erstes ist geschlossen + entschieden ⇒ entfernt
    svc.stop();
  });
});
