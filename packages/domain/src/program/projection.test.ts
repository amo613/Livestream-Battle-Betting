import { describe, expect, it } from 'vitest';
import { applyTick, priceABps } from '../pricing/cpmm.ts';
import { projectTick } from './projection.ts';

const L0 = 1_000_000_000n;
// Markt nach Eröffnung bei p0 = 50 %: Reserven L0/L0, Tick 0, τ 301
const fresh = { l0: L0, l: L0, rA: L0, rB: L0, tickId: 0n, tauS: 301, durationS: 301 };

describe('projectTick', () => {
  it('neuerer Tick: Tiefe und Reserven wie apply_tick, τ aus dem Tick', () => {
    const p = projectTick(fresh, { tickId: 1n, tauS: 150, pModelBps: 8_000 });
    const ref = applyTick(L0, 150, 301, 8_000n, { rA: L0, rB: L0 });
    expect(p).toEqual({ reserves: ref.reserves, l: ref.l, tauS: 150 });
    // Handrechnung: L = L0·√(150/301) ≈ 705,9 tUSDC; w = 0,5 + 0,5·(1 − 150/301) ≈ 0,751; p_target ≈ 0,751·0,80 + 0,249·0,50 ≈ 72,5 %
    expect(p.l).toBeGreaterThan(705_000_000n);
    expect(p.l).toBeLessThan(707_000_000n);
    expect(Number(priceABps(p.reserves))).toBeGreaterThanOrEqual(7_240);
    expect(Number(priceABps(p.reserves))).toBeLessThanOrEqual(7_260);
  });
  it('gleicher oder älterer Tick: Markt-Stand unverändert, τ des Markts', () => {
    const traded = { ...fresh, rA: 900_000_000n, rB: 1_111_111_112n, l: 950_000_000n, tickId: 3n, tauS: 120 };
    expect(projectTick(traded, { tickId: 3n, tauS: 118, pModelBps: 9_000 })).toEqual({ reserves: { rA: 900_000_000n, rB: 1_111_111_112n }, l: 950_000_000n, tauS: 120 });
    expect(projectTick(traded, { tickId: 2n, tauS: 118, pModelBps: 9_000 }).l).toBe(950_000_000n);
  });
});
