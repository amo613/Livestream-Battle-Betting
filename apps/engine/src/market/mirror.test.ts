import { describe, expect, it } from "vitest";
import type { BattleTick } from "@cbm/domain/types";
import { applyTick, priceABps, reservesFor } from "@cbm/domain/pricing/cpmm";
import { averageRate, pModelBps } from "@cbm/domain/pricing/model";
import { MarketMirror, TICK_STALE_MS } from "./mirror.ts";

const L0 = 1_000_000_000n;
const T0 = 1_788_470_000_000;
const tick = (i: number, a: number, b: number, tauS: number, stepMs = 2000): BattleTick => ({ battleId: "7", t: T0 + i * stepMs, scoreA: a, scoreB: b, tauS, durationS: 301, status: 1, source: "selfmade-poll" });
const chainOf = (m: MarketMirror, tickId: bigint) => ({ rA: m.reserves.rA, rB: m.reserves.rB, l: m.l, tickId, ...m.book });

describe("MarketMirror (Pull-Oracle, PLAN.md §13)", () => {
  it("öffnet auf p0; jeder Oracle-Tick wird zum signierbaren Stand mit steigender tickId, ohne Send", () => {
    const m = new MarketMirror("7", "pk", L0, 0.5, 301, 290, T0);
    expect(m.priceABps).toBe(5000);
    expect(m.signable(T0)).toBeNull(); // vor dem ersten Tick gibt es nichts zu signieren
    for (let i = 1; i <= 5; i++) m.tick(tick(i, 1000 + i, 500, 290 - 2 * i));
    const cur = m.signable(T0 + 5 * 2000)!;
    expect(cur.tickId).toBe(5n);
    expect(cur.battleId).toBe(7n);
    expect([cur.scoreA, cur.scoreB, cur.tauS]).toEqual([1005n, 500n, 280]);
    expect(cur.pModelBps).toBe(pModelBps({ scoreA: 1005, scoreB: 500, tauS: 280, ratePerS: averageRate(1005, 500, 280, 301), p0: 0.5 }));
    expect(m.snapshot().tickId).toBe(5);
    expect(m.priceHistory.length).toBe(6);
  });

  it("Projektion: der angezeigte Preis ist Chain-Stand plus EINMAL der aktuelle Tick, nicht die Summe aller Ticks", () => {
    const m = new MarketMirror("7", "pk", L0, 0.5, 301, 290, T0);
    m.tick(tick(1, 100, 900, 288));
    m.tick(tick(2, 100, 2000, 286));
    m.tick(tick(3, 100, 5000, 284));
    // die Chain hat noch nichts angewendet (tickId 0, Reserven wie bei der Eröffnung)
    const expected = applyTick(L0, 284, 301, BigInt(m.pModelBps), reservesFor(L0, 5000n));
    expect(m.reserves).toEqual(expected.reserves);
    expect(m.l).toBe(expected.l);
    expect(m.priceABps).toBe(Number(priceABps(expected.reserves)));
    expect(m.priceABps).toBeLessThan(5000); // B führt klar
  });

  it("syncFromChain: Trade mit unserem Tick ⇒ Chain-Stand wird Basis, Projektion entfällt bis zum nächsten Tick", () => {
    const m = new MarketMirror("7", "pk", L0, 0.5, 301, 290, T0);
    m.tick(tick(1, 3000, 1000, 250));
    const projected = m.reserves;
    // ein Nutzer hat mit Tick 1 gehandelt: Chain hat Tick 1 angewendet und danach den Kauf gebucht
    const chain = { rA: projected.rA - 5_000_000n, rB: projected.rB + 5_000_000n, l: m.l, tickId: 1n, sharesOutA: 9_000_000n, sharesOutB: 0n, collateralIn: 4_950_000n, housePaid: 0n, costBasisTotal: 4_950_000n };
    m.syncFromChain(chain);
    expect(m.reserves).toEqual({ rA: chain.rA, rB: chain.rB });
    expect(m.snapshot().sharesOutA).toBe(9_000_000n);
    expect(m.snapshot().tickId).toBe(1);
    // nächster Tick projiziert wieder auf den Chain-Stand (nicht auf den alten Spiegelstand)
    m.tick(tick(2, 3100, 1000, 248));
    const again = applyTick(L0, 248, 301, BigInt(m.pModelBps), { rA: chain.rA, rB: chain.rB });
    expect(m.reserves).toEqual(again.reserves);
    expect(m.signable(T0 + 4000)!.tickId).toBe(2n);
  });

  it("syncFromChain zieht die tickId nach, wenn die Chain vorn liegt; ein Admin-Halt sperrt das Signieren", () => {
    const m = new MarketMirror("7", "pk", L0, 0.5, 301, 290, T0);
    m.tick(tick(1, 100, 100, 288));
    m.syncFromChain(chainOf(m, 5n));
    expect(m.snapshot().tickId).toBe(5);
    m.tick(tick(2, 100, 100, 286));
    expect(m.signable(T0 + 4000)!.tickId).toBe(6n);
    m.syncFromChain({ ...chainOf(m, 6n), halted: true });
    expect(m.status).toBe("suspended");
    expect(m.signable(T0 + 4000)).toBeNull();
    m.syncFromChain({ ...chainOf(m, 6n), halted: false });
    expect(m.status).toBe("open");
    expect(m.signable(T0 + 4000)).not.toBeNull();
  });

  it("Frische: ohne neuen Oracle-Tick seit 10 s wird nichts signiert (Datenlücke), danach wieder", () => {
    const m = new MarketMirror("7", "pk", L0, 0.5, 301, 290, T0);
    m.tick(tick(1, 1000, 500, 288));
    expect(m.signable(T0 + 2000 + TICK_STALE_MS)).not.toBeNull();
    expect(m.signable(T0 + 2000 + TICK_STALE_MS + 1)).toBeNull();
    m.tick(tick(10, 1000, 500, 270));
    expect(m.signable(T0 + 20_000 + 500)).not.toBeNull();
  });

  it("Markt-Dauer statt Modell-T: Verlängerung (T = 361) ändert Projektion und Gebühr genau wie im Programm", () => {
    const m = new MarketMirror("7", "pk", L0, 0.5, 361, 350, T0);
    m.tick({ ...tick(1, 3000, 1000, 300), durationS: 361 });
    const ref = applyTick(L0, 300, 361, BigInt(m.pModelBps), reservesFor(L0, 5000n));
    expect(m.reserves).toEqual(ref.reserves);
    expect(m.l).toBe(ref.l);
    expect(m.feeBps).toBe(120 + Math.floor((200 * ((361 - 300) * (361 - 300))) / (361 * 361))); // 120 + 200·((T−τ)/T)² = 125
  });

  it("Uhr: τ < 8 s pausiert, kein Tick wird signiert; Gebührenrampe folgt τ", () => {
    const m = new MarketMirror("7", "pk", L0, 0.5, 301, 290, T0);
    m.tick(tick(1, 1000, 500, 200));
    expect(m.status).toBe("open");
    m.tick(tick(2, 1000, 3000, 7));
    expect(m.status).toBe("suspended");
    expect(m.signable(T0 + 4000)).toBeNull();
    m.tick(tick(3, 1000, 3000, 5));
    expect(m.feeBps).toBeGreaterThan(300); // 120 + 200·((301−5)/301)² ≈ 313
  });

  it("resolve/void frieren den Zustand ein: spätere Ticks ändern nichts, nichts ist signierbar", () => {
    const m = new MarketMirror("7", "pk", L0, 0.5, 301, 290, T0);
    m.tick(tick(1, 8000, 4000, 60));
    m.resolve("A");
    m.tick(tick(2, 9000, 4000, 58));
    expect(m.snapshot()).toMatchObject({ status: "resolved", winner: "A", tickId: 1 });
    expect(m.signable(T0 + 4000)).toBeNull();
    const v = new MarketMirror("8", "pk", L0, 0.5, 301, 290, T0);
    v.void("room_offline");
    expect(v.snapshot().status).toBe("void");
    expect(v.voidReason).toBe("room_offline");
  });
});
