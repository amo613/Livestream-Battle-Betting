// Market-Service end-to-end gegen echte Fixtures: Tracker → Service → aufzeichnender Keeper + Fake-DB.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Keypair } from "@solana/web3.js";
import { signTick, verifyTick } from "@cbm/domain/program/signed-tick";
import type { BattleSummary, VoidReason } from "@cbm/domain/types";
import type { Keeper, SettleResult } from "../keeper/types.ts";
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
  async resolve(battleId: string, winner: "A" | "B", scoreA: number, scoreB: number, endMs: number): Promise<SettleResult> {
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
  closeOutcome: "closed" | "gone" | "not_closable" | "error" = "closed";
  async closeMarkets(battleIds: string[]) {
    this.rec("closeMarkets", battleIds);
    return new Map(battleIds.map((id) => [id, this.closeOutcome]));
  }
  creditOutcome: "credited" | "already" | "skipped" = "credited";
  creditError: Error | null = null;
  async creditCreators(battleId: string) {
    this.rec("creditCreators", battleId);
    if (this.creditError) throw this.creditError;
    return this.creditOutcome;
  }
  stats() {
    return "";
  }
  async drain() {}
  names = () => this.calls.map((c) => c.name);
  of = (name: string) => this.calls.filter((c) => c.name === name);
}

const TICK_SIGNER = Keypair.generate();
const deps = (keeper: Keeper, db: ReturnType<typeof fakeDb>) => ({ keeper, db, l0: 1_000_000_000n, signTick: (t: Parameters<typeof signTick>[0]) => signTick(t, TICK_SIGNER.secretKey) });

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
  claimMarketsAwaitingCreatorCredit: vi.fn(async (): Promise<{ battleId: string; attempts: number }[] | undefined> => []),
  markCreatorsCredited: vi.fn(async () => undefined),
  bumpCreditAttempts: vi.fn(async () => undefined),
  claimMarketsAwaitingClose: vi.fn(async (): Promise<{ battleId: string; attempts: number }[] | undefined> => []),
  markMarketClosed: vi.fn(async () => undefined),
  bumpCloseAttempts: vi.fn(async () => undefined),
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
  it("öffnet bei τ ≥ 90 mit Elo-Prior, wendet Ticks nur im Spiegel an (kein Send), löst mit dem TikTok-Ergebnis auf und aktualisiert Elo", async () => {
    const keeper = new RecordingKeeper();
    const db = fakeDb();
    const svc = startMarketService(deps(keeper, db));
    const pushed: string[] = [];
    svc.events.on("market", (m) => pushed.push(m.status));
    const removed: string[] = [];
    svc.events.on("removed", (id) => removed.push(id));

    const rows = loadFixture("normal_result");
    const id = "7681420848466725640";
    // Ergebnisfenster 60 s: ein Poll nach der Aufzeichnung (die endet 47 s nach dem Battle-Ende)
    const track = await replay([...rows, { ...rows[rows.length - 1]!, t: rows[rows.length - 1]!.t + 20_000 }]);

    const open = keeper.of("openMarket")[0]!;
    expect((open.args[0] as BattleSummary).battleId).toBe(id);
    expect(open.args[1]).toBe(5000); // beide 1500 ⇒ p0 = 0,5
    expect(open.args[2]).toBe(1_000_000_000n);
    expect(db.ratings).toHaveBeenCalledWith([track.finished[0]!.hostUserId, track.finished[0]!.rivalUserId]);

    // Pull-Oracle: der Keeper sendet weder Ticks noch Halts; jeder Oracle-Tick wird im Spiegel angewendet und gepusht
    expect(keeper.names().every((n) => n === "openMarket" || n === "resolve" || n === "crankClaims" || n === "creditCreators" || n === "closeMarkets")).toBe(true);
    expect(db.tick.mock.calls.length).toBeGreaterThan(5);

    // Ergebnis kommt erst ~20 s nach Ende, bis dahin pending; danach resolve + crank, einmal
    const b = track.current ?? track.finished[0]!;
    const res = keeper.of("resolve");
    expect(res).toHaveLength(1);
    expect(res[0]!.args).toEqual([id, "A", b.result![b.hostUserId]!.score, b.result![b.rivalUserId!]!.score, b.endTimeMs]);
    expect(keeper.of("crankClaims")).toHaveLength(1);
    // Creator-Beteiligung (PLAN §14): nach dem Crank genau eine Gutschrift, in der DB abgehakt
    expect(keeper.of("creditCreators").map((c) => c.args[0])).toEqual([id]);
    expect(keeper.names().indexOf("creditCreators")).toBeGreaterThan(keeper.names().indexOf("crankClaims"));
    expect(db.markCreatorsCredited).toHaveBeenCalledWith(id);
    // Markt-Konto schließen (PLAN §14.7): nach Crank und Gutschrift, in der DB abgehakt
    expect(keeper.of("closeMarkets").map((c) => c.args[0])).toEqual([[id]]);
    expect(keeper.names().indexOf("closeMarkets")).toBeGreaterThan(keeper.names().indexOf("creditCreators"));
    expect(db.markMarketClosed).toHaveBeenCalledWith(id);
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
    const svc = startMarketService(deps(keeper, db));
    const rows = loadFixture("offline_before_end");
    const id = "7681422085356587777";
    await replay(rows);
    expect(keeper.of("openMarket")).toHaveLength(1);
    expect(keeper.of("voidMarket")[0]!.args).toEqual([id, "room_offline"]);
    expect(keeper.of("resolve")).toHaveLength(0);
    expect(keeper.of("creditCreators").map((c) => c.args[0])).toEqual([id]); // auch beim Void
    expect(db.markCreatorsCredited).toHaveBeenCalledWith(id);
    expect(db.updateRatings).not.toHaveBeenCalled();
    expect(db.battle).toHaveBeenLastCalledWith(expect.objectContaining({ battleId: id, status: "void", voidReason: "room_offline" }));
    expect(svc.summaries()).toHaveLength(0); // geschlossen + entschieden ⇒ entfernt
    svc.stop();
  });

  it("Übergabe: spät erkanntes erstes Battle (τ < 90) bekommt keinen Markt, wird aber aufgelöst; zweites öffnet", async () => {
    const keeper = new RecordingKeeper();
    const db = fakeDb();
    const svc = startMarketService(deps(keeper, db));
    await replay(loadFixture("handoff_next_battle"));
    expect(keeper.of("openMarket").map((c) => (c.args[0] as BattleSummary).battleId)).toEqual(["7681421834307177224"]);
    expect(keeper.of("resolve")).toHaveLength(0);
    expect(db.battle).toHaveBeenCalledWith(expect.objectContaining({ battleId: "7681420440448371464", status: "resolved", winner: "B" })); // Host hat verloren
    expect(svc.summaries().map((s) => s.battleId)).toEqual(["7681421834307177224"]); // erstes ist geschlossen + entschieden ⇒ entfernt
    // Erstzustand für die Battle-Seite: Battle plus Markt (der zweite hat einen), unbekannt ⇒ null
    const state = svc.battle("7681421834307177224");
    expect(state?.battle.battleId).toBe("7681421834307177224");
    expect(state?.market?.battleId).toBe("7681421834307177224");
    expect(svc.battle("7681420440448371464")).toBeNull();
    svc.stop();
  });
});

// ---- Lebenszyklus-Fixes 06.09.2026: verschwundenes Battle, Resolve-Fehler, Reihenfolge removed/push, Sicherheitsnetz
describe("market service: Abschluss und Aufräumen", () => {
  const rows = loadFixture("normal_result");
  const id = "7681420848466725640";
  const live = rows.slice(0, 40);
  const lastLive = live[live.length - 1]!;
  const goneRow = (t: number): Row => ({ ...lastLive, t, linkMic: null, battleInfo: {} });

  it("Battle verschwindet bei TikTok: Markt wird data_gap gevoidet, Battle entfernt, danach keine Pushes und keine Ticks mehr", async () => {
    const keeper = new RecordingKeeper();
    const db = fakeDb();
    const svc = startMarketService(deps(keeper, db));
    const order: string[] = [];
    svc.events.on("battle", (b) => order.push(`battle:${b.status}`));
    svc.events.on("market", (m) => order.push(`market:${m.status}`));
    svc.events.on("removed", () => order.push("removed"));
    const track = await replay(live);
    expect(keeper.of("openMarket")).toHaveLength(1);
    const ticksBefore = db.tick.mock.calls.length;
    const t0 = lastLive.t;
    for (let dt = 2_000; dt <= 32_000; dt += 2_000) {
      row = goneRow(t0 + dt);
      vi.setSystemTime(row.t);
      await pollOnce(track);
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(keeper.of("voidMarket")[0]!.args).toEqual([id, "data_gap"]);
    expect(keeper.of("resolve")).toHaveLength(0);
    expect(keeper.of("crankClaims")).toHaveLength(1);
    expect(db.tick.mock.calls.length).toBe(ticksBefore); // keine Ticks für ein Battle ohne Scores/nach der Entscheidung
    expect(db.updateRatings).not.toHaveBeenCalled();
    expect(db.battle).toHaveBeenLastCalledWith(expect.objectContaining({ battleId: id, status: "void", voidReason: "data_gap" }));
    expect(svc.summaries()).toHaveLength(0);
    expect(svc.markets()).toHaveLength(0);
    // `removed` ist die letzte Nachricht: kein battle/market-Push danach (sonst legt der Browser das Battle wieder an)
    expect(order[order.length - 1]).toBe("removed");
    expect(order.filter((o) => o === "removed")).toHaveLength(1);
    // danach noch ein Tracker-Poll: nichts mehr gepusht
    const n = order.length;
    row = goneRow(t0 + 34_000);
    vi.setSystemTime(row.t);
    await pollOnce(track);
    await vi.advanceTimersByTimeAsync(0);
    expect(order.length).toBe(n);
    svc.stop();
  });

  it("Resolve scheitert endgültig (auch der Void-Fallback): kein Elo, kein Gewinner in der DB, Markt gilt als void/unreachable", async () => {
    class FailingKeeper extends RecordingKeeper {
      override async resolve(battleId: string, winner: "A" | "B", scoreA: number, scoreB: number, endMs: number): Promise<SettleResult> {
        this.calls.push({ name: "resolve", args: [battleId, winner, scoreA, scoreB, endMs] });
        throw new Error("429 Too Many Requests");
      }
    }
    const keeper = new FailingKeeper();
    const db = fakeDb();
    const svc = startMarketService(deps(keeper, db));
    const statuses: string[] = [];
    svc.events.on("market", (m) => statuses.push(m.status));
    await replay([...rows, { ...rows[rows.length - 1]!, t: rows[rows.length - 1]!.t + 20_000 }]);
    expect(keeper.of("resolve")).toHaveLength(1);
    expect(keeper.of("crankClaims")).toHaveLength(0); // Markt ist on-chain noch offen: nichts zu cranken
    expect(keeper.of("creditCreators")).toHaveLength(0); // und nichts gutzuschreiben
    expect(db.updateRatings).not.toHaveBeenCalled();
    expect(db.market).toHaveBeenLastCalledWith(expect.objectContaining({ battleId: id, status: "void", voidReason: "unreachable", resolvedTx: null }));
    expect(db.battle).toHaveBeenLastCalledWith(expect.objectContaining({ battleId: id, status: "void", voidReason: "unreachable" }));
    expect(db.event).toHaveBeenCalledWith("market_void", id, expect.objectContaining({ reason: "unreachable", intendedWinner: "A", onChain: "open" }));
    expect(statuses).toContain("resolved"); // Spiegel wurde vor dem Chain-Aufruf geschlossen …
    expect(statuses[statuses.length - 1]).toBe("void"); // … und danach auf void korrigiert
    expect(svc.summaries()).toHaveLength(0);
    svc.stop();
  });

  it("Resolve landet als Void auf der Chain (Fallback): Ergebnis zählt nicht, Crank läuft, kein Elo", async () => {
    class VoidingKeeper extends RecordingKeeper {
      override async resolve(battleId: string, winner: "A" | "B", scoreA: number, scoreB: number, endMs: number) {
        this.calls.push({ name: "resolve", args: [battleId, winner, scoreA, scoreB, endMs] });
        return { kind: "voided" as const, signature: "sig-void-fallback" };
      }
    }
    const keeper = new VoidingKeeper();
    const db = fakeDb();
    const svc = startMarketService(deps(keeper, db));
    await replay([...rows, { ...rows[rows.length - 1]!, t: rows[rows.length - 1]!.t + 20_000 }]);
    expect(keeper.of("crankClaims")).toHaveLength(1);
    expect(keeper.of("creditCreators")).toHaveLength(1); // Void-Fallback ist ein Settlement
    expect(db.updateRatings).not.toHaveBeenCalled();
    expect(db.market).toHaveBeenLastCalledWith(expect.objectContaining({ status: "void", voidReason: "unreachable", resolvedTx: "sig-void-fallback" }));
    svc.stop();
  });

  it("Sicherheitsnetz: entschiedenes Battle ohne `closed` fliegt nach 2 min Stille aus dem Snapshot", async () => {
    const keeper = new RecordingKeeper();
    const db = fakeDb();
    const svc = startMarketService(deps(keeper, db));
    const removed: string[] = [];
    svc.events.on("removed", (b) => removed.push(b));
    await replay(live);
    // Tracker liefert ab jetzt nichts mehr (kein Poll), der 5-s-Sweep entscheidet data_gap nach 30 s Stille …
    await vi.advanceTimersByTimeAsync(35_000);
    expect(keeper.of("voidMarket")[0]!.args).toEqual([id, "data_gap"]);
    expect(removed).toEqual([]);
    // … und räumt nach 2 min ohne Tracker-Ereignis auf, auch ohne `closed`
    await vi.advanceTimersByTimeAsync(125_000);
    expect(removed).toEqual([id]);
    expect(svc.summaries()).toHaveLength(0);
    svc.stop();
  });
});

// ---- Pull-Oracle (PLAN.md §13): signierter Tick nur für offene, unpausierte, unentschiedene Märkte
describe("market service: signierter Tick", () => {
  const rows = loadFixture("normal_result");
  const id = "7681420848466725640";

  it("liefert den aktuellen Spiegel-Tick, signiert mit dem Keeper-Key; unbekannter Markt und entschiedener Markt werden verweigert", async () => {
    const keeper = new RecordingKeeper();
    const db = fakeDb();
    const svc = startMarketService(deps(keeper, db));
    expect(svc.signedTick("nope")).toEqual({ ok: false, reason: "unknown_market" });
    await replay(rows.slice(0, 30));
    const snap = svc.markets().find((m) => m.battleId === id)!;
    expect(snap.status).toBe("open");
    const r = svc.signedTick(id);
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error("unreachable");
    expect(r.signed.tick.battleId).toBe(BigInt(id));
    expect(Number(r.signed.tick.tickId)).toBe(snap.tickId);
    expect(r.signed.tick.pModelBps).toBe(snap.pModelBps);
    expect(r.signed.tick.tauS).toBe(snap.tauS);
    expect(r.signed.tick.issuedTs).toBe(Math.floor(Date.now() / 1000)); // Fake-Timer: Uhr steht auf der Fixture-Zeit
    expect(verifyTick(r.signed)).toBe(true);
    expect(Buffer.from(r.signed.signer)).toEqual(Buffer.from(TICK_SIGNER.publicKey.toBytes()));
    // Battle zu Ende und entschieden ⇒ kein Tick mehr
    await replay([...rows.slice(30), { ...rows[rows.length - 1]!, t: rows[rows.length - 1]!.t + 20_000 }]);
    expect(svc.signedTick(id)).toEqual({ ok: false, reason: "unknown_market" }); // entfernt nach dem Settlement
    svc.stop();
  });

  it("Oracle-Lücke: 10 s ohne neuen Tick ⇒ kein signierter Tick, obwohl der Markt offen bleibt", async () => {
    const keeper = new RecordingKeeper();
    const db = fakeDb();
    const svc = startMarketService(deps(keeper, db));
    await replay(rows.slice(0, 30));
    expect(svc.signedTick(id).ok).toBe(true);
    vi.setSystemTime(rows[29]!.t + 10_001);
    expect(svc.signedTick(id)).toEqual({ ok: false, reason: "not_tradable" });
    svc.stop();
  });

  it("τ < 8 s: Markt pausiert, kein Tick wird signiert", async () => {
    const keeper = new RecordingKeeper();
    const db = fakeDb();
    const svc = startMarketService(deps(keeper, db));
    // bis kurz vor Ende laufen lassen: die letzte Live-Zeile mit τ < 8
    const endOf = (r: Row) => Number(r.linkMic?.battle_settings?.start_time_ms ?? 0) + Number(r.linkMic?.battle_settings?.duration ?? 301) * 1000;
    const lastLow = rows.findIndex((r) => r.linkMic?.battle_settings?.start_time_ms && r.t > endOf(r) - 7_000 && r.t < endOf(r));
    expect(lastLow).toBeGreaterThan(0);
    await replay(rows.slice(0, lastLow + 1));
    const snap = svc.markets().find((m) => m.battleId === id)!;
    expect(snap.status).toBe("suspended");
    expect(svc.signedTick(id)).toEqual({ ok: false, reason: "not_tradable" });
    svc.stop();
  });
});

// ---- Creator-Beteiligung (PLAN §14): Gutschrift-Nachlauf über die DB-Warteschlange
describe("market service: creator credit sweep", () => {
  it("scheiternde Gutschrift zählt einen Versuch; der Nachlauf holt sie alle 2 min nach und hakt ab; „skipped“ und „already“ gelten als erledigt", async () => {
    const keeper = new RecordingKeeper();
    const db = fakeDb();
    keeper.creditError = new Error("429 Too Many Requests");
    const svc = startMarketService(deps(keeper, db));
    const rows = loadFixture("normal_result");
    const id = "7681420848466725640";
    await replay([...rows, { ...rows[rows.length - 1]!, t: rows[rows.length - 1]!.t + 20_000 }]);
    expect(keeper.of("creditCreators")).toHaveLength(1);
    expect(db.bumpCreditAttempts).toHaveBeenCalledWith(id);
    expect(db.markCreatorsCredited).not.toHaveBeenCalled();
    // Nachlauf: DB liefert den Markt, der zweite Versuch klappt
    keeper.creditError = null;
    keeper.creditOutcome = "credited";
    db.claimMarketsAwaitingCreatorCredit.mockResolvedValueOnce([{ battleId: id, attempts: 2 }]);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(keeper.of("creditCreators")).toHaveLength(2);
    expect(db.claimMarketsAwaitingCreatorCredit).toHaveBeenLastCalledWith(3, expect.any(Number)); // Versuch wird beim Beanspruchen gezählt
    expect(db.bumpCreditAttempts).toHaveBeenCalledTimes(1); // nur der direkte Weg zählt selbst
    expect(db.markCreatorsCredited).toHaveBeenCalledWith(id);
    expect(db.event).toHaveBeenCalledWith("creators_credited", id, {});
    // nichts zu tun (kein Trade) ⇒ abgehakt, kein Event
    db.event.mockClear();
    keeper.creditOutcome = "skipped";
    db.claimMarketsAwaitingCreatorCredit.mockResolvedValueOnce([{ battleId: "other", attempts: 1 }]);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(db.markCreatorsCredited).toHaveBeenCalledWith("other");
    expect(db.event).not.toHaveBeenCalledWith("creators_credited", "other", {});
    svc.stop();
  });
  it("Markt-Konto schließen: Restposition zählt einen Versuch, der Nachlauf schließt später; „gone“ gilt als erledigt", async () => {
    const keeper = new RecordingKeeper();
    const db = fakeDb();
    keeper.closeOutcome = "not_closable";
    const svc = startMarketService(deps(keeper, db));
    const rows = loadFixture("normal_result");
    const id = "7681420848466725640";
    await replay([...rows, { ...rows[rows.length - 1]!, t: rows[rows.length - 1]!.t + 20_000 }]);
    expect(keeper.of("closeMarkets")).toHaveLength(1);
    expect(db.bumpCloseAttempts).toHaveBeenCalledWith(id);
    expect(db.markMarketClosed).not.toHaveBeenCalled();
    keeper.closeOutcome = "closed";
    db.claimMarketsAwaitingClose.mockResolvedValueOnce([{ battleId: id, attempts: 2 }]);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(keeper.of("closeMarkets")).toHaveLength(2);
    expect(db.markMarketClosed).toHaveBeenCalledWith(id);
    expect(db.bumpCloseAttempts).toHaveBeenCalledTimes(1); // Nachlauf zählt beim Beanspruchen, nicht hier
    keeper.closeOutcome = "gone";
    db.claimMarketsAwaitingClose.mockResolvedValueOnce([{ battleId: "old", attempts: 1 }]);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(db.markMarketClosed).toHaveBeenCalledWith("old");
    svc.stop();
  });
});
