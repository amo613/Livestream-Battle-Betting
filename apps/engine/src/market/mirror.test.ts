import { describe, expect, it } from "vitest";
import type { BattleTick } from "@cbm/domain/types";
import { priceABps } from "@cbm/domain/pricing/cpmm";
import { averageRate, pModelBps } from "@cbm/domain/pricing/model";
import { MarketMirror } from "./mirror.ts";

const L0 = 1_000_000_000n;
const T0 = 1_788_470_000_000;
const tick = (i: number, a: number, b: number, tauS: number, stepMs = 2000): BattleTick => ({ battleId: "b", t: T0 + i * stepMs, scoreA: a, scoreB: b, tauS, durationS: 301, status: 1, source: "selfmade-poll" });

describe("MarketMirror", () => {
  it("öffnet auf p0 und bewegt den Preis Richtung Modell", () => {
    const m = new MarketMirror("b", "pk", L0, 0.5, 290, T0);
    expect(m.priceABps).toBe(5000);
    expect(m.snapshot().eMax).toBe(400_000_000n);
    // A führt 1000:500, Modell klar > 50 %; alle 10 s ⇒ jeder Tick ist per Zeit fällig und wird gepostet
    let prevGap = Infinity;
    for (let i = 1; i <= 8; i++) {
      const out = m.tick(tick(i, 1000 + i, 500, 290 - 10 * i, 10_000));
      expect(out.post).not.toBeNull();
      const gap = Math.abs(m.pModelBps - m.priceABps);
      expect(gap).toBeLessThanOrEqual(prevGap);
      prevGap = gap;
    }
    expect(m.pModelBps).toBeGreaterThan(6000);
    expect(m.priceABps).toBeGreaterThan(5000);
    expect(m.priceABps).toBeLessThanOrEqual(m.pModelBps);
    expect(m.snapshot().tickId).toBe(8);
    expect(m.priceHistory.length).toBe(9);
  });

  it("Throttle: postet nur bei ≥ 1 Punkt Bewegung oder nach 10 s", () => {
    const m = new MarketMirror("b", "pk", L0, 0.5, 290, T0);
    expect(m.tick(tick(1, 100, 100, 288)).post).not.toBeNull();
    for (let i = 2; i <= 5; i++) expect(m.tick(tick(i, 100, 100, 290 - 2 * i)).post).toBeNull(); // 2 bis 8 s, keine Bewegung
    expect(m.tick(tick(6, 100, 100, 278)).post).not.toBeNull(); // 10 s ⇒ fällig
    const before = m.pModelBps;
    const out = m.tick(tick(7, 5000, 100, 276)); // großer Sprung ⇒ Bewegung
    expect(out.post?.pModelBps).toBeGreaterThan(before + 100);
    expect(out.post?.tickId).toBe(3n);
  });

  it("suspendiert nur per Uhr bei τ < 8; ein Score-Sprung postet den Preis, hält aber nicht an", () => {
    const m = new MarketMirror("b", "pk", L0, 0.5, 290, T0);
    m.tick(tick(1, 1000, 500, 200));
    const jump = m.tick(tick(2, 1000, 3000, 198)); // Δlead 2500 > 25 % von 4000
    expect(jump.suspend).toBe(false);
    expect(jump.post).not.toBeNull();
    expect(m.status).toBe("open");
    const late = m.tick(tick(4, 1000, 3000, 7));
    expect(late.suspend).toBe(true);
    expect(m.tick(tick(5, 1000, 3000, 5)).resume).toBe(false);
    expect(m.feeBps).toBeGreaterThan(380); // Rampe fast voll: 100 + 300·((301−5)/301)²
  });

  it("Modellwert stimmt mit der Domänenfunktion überein; resolve/void frieren den Zustand ein", () => {
    const m = new MarketMirror("b", "pk", L0, 0.5, 290, T0);
    const t = tick(1, 8000, 4000, 60);
    m.tick(t);
    expect(m.pModelBps).toBe(pModelBps({ scoreA: 8000, scoreB: 4000, tauS: 60, ratePerS: averageRate(8000, 4000, 60, 301), p0: 0.5 }));
    m.resolve("A");
    expect(m.tick(tick(2, 9000, 4000, 58)).post).toBeNull();
    expect(m.snapshot()).toMatchObject({ status: "resolved", winner: "A", tickId: 1 });
    const v = new MarketMirror("c", "pk", L0, 0.5, 290, T0);
    v.void("room_offline");
    expect(v.snapshot().status).toBe("void");
    expect(v.voidReason).toBe("room_offline");
  });
});

describe("syncFromChain", () => {
  it("übernimmt Reserven, Tiefe und Handelsbuch der Chain; der Preis folgt den Chain-Reserven", () => {
    const m = new MarketMirror("b", "pk", 1_000_000_000n, 0.5, 290, 0);
    const chain = { rA: 400_000_000n, rB: 900_000_000n, l: 600_000_000n, sharesOutA: 5_000_000n, sharesOutB: 0n, collateralIn: 3_000_000n, housePaid: 0n, costBasisTotal: 3_000_000n };
    m.syncFromChain(chain);
    const s = m.snapshot();
    expect(s.rA).toBe(chain.rA);
    expect(s.rB).toBe(chain.rB);
    expect(s.l).toBe(chain.l);
    expect(s.sharesOutA).toBe(chain.sharesOutA);
    expect(s.collateralIn).toBe(chain.collateralIn);
    // Preis A = rB / (rA + rB) = 900 / 1300 ≈ 6923 bps
    expect(s.priceABps).toBe(Number(priceABps({ rA: chain.rA, rB: chain.rB })));
    expect(s.priceABps).toBe(6923);
  });
});
