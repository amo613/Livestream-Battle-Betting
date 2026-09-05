import { describe, expect, it } from 'vitest';
import { DEFAULT_MODEL, averageRate, muFromPrior, pModel, pModelBps, phi, phiInv, sigmaEff, toBps, floorAt } from './model.ts';

describe('phi / phiInv', () => {
  it('Standardwerte der Normalverteilung', () => {
    expect(phi(0)).toBeCloseTo(0.5, 6);
    expect(phi(1.96)).toBeCloseTo(0.975, 4);
    expect(phi(-1.96)).toBeCloseTo(0.025, 4);
    expect(phi(1.2816)).toBeCloseTo(0.9, 3);
    expect(phi(3)).toBeCloseTo(0.99865, 4);
  });
  it('Inverse passt zu Φ', () => {
    expect(phiInv(0.5)).toBeCloseTo(0, 9);
    expect(phiInv(0.9)).toBeCloseTo(1.28155, 4);
    expect(phiInv(0.025)).toBeCloseTo(-1.95996, 4);
    for (const p of [0.01, 0.1, 0.3, 0.7, 0.95, 0.999]) expect(phi(phiInv(p))).toBeCloseTo(p, 6);
  });
});

describe('pModel', () => {
  it('ohne Sockel: 4.000 Vorsprung bei 60 s und σ ≈ 403 ⇒ ≈ 90 %', () => {
    // z = 4000 / (403·√60) = 4000 / 3121,6 = 1,2814 ⇒ Φ = 0,8999
    expect(pModel(4_000, 60, 403)).toBeCloseTo(0.9, 2);
  });
  it('Gleichstand ⇒ 50 % (auch mit Sockel), Führung ⇒ > 50 %, Rückstand spiegelt', () => {
    expect(pModel(0, 100, 400)).toBeCloseTo(0.5, 6); // erf-Approximation, |Fehler| < 1,5e-7
    expect(pModel(0, 100, 400, 0, 0.14)).toBeCloseTo(0.5, 6);
    expect(pModel(500, 100, 400)).toBeGreaterThan(0.5);
    expect(pModel(500, 100, 400, 0, 0.14) + pModel(-500, 100, 400, 0, 0.14)).toBeCloseTo(1, 9);
  });
  it('gleicher Vorsprung wird sicherer, je weniger Zeit bleibt', () => {
    expect(pModel(2_000, 30, 400)).toBeGreaterThan(pModel(2_000, 200, 400));
  });
  it('Comeback-Sockel: uneinholbarer Vorsprung ⇒ 1 − f, hoffnungsloser Rückstand ⇒ f', () => {
    expect(pModel(1_000_000, 30, 400, 0, 0.14)).toBeCloseTo(0.86, 6);
    expect(pModel(-1_000_000, 30, 400, 0, 0.14)).toBeCloseTo(0.14, 6);
  });
  it('Klammer 1 %..99 % und Ende aus Vorsprung', () => {
    expect(pModel(100_000, 1, 400)).toBe(0.99);
    expect(pModel(1, 0, 400)).toBe(0.99);
    expect(pModel(-1, 0, 400)).toBe(0.01);
    expect(pModel(0, 0, 400)).toBe(0.5);
  });
  it('Prior über Drift: μ so, dass bei τ = T genau p0 herauskommt, mit und ohne Sockel', () => {
    const sigma = 400;
    expect(pModel(0, 301, sigma, muFromPrior(0.7, sigma, 301))).toBeCloseTo(0.7, 6);
    expect(pModel(0, 301, sigma, muFromPrior(0.7, sigma, 301, 0.14), 0.14)).toBeCloseTo(0.7, 6);
    // und bei τ → klein verblasst der Prior
    expect(pModel(0, 5, sigma, muFromPrior(0.7, sigma, 301))).toBeLessThan(0.6);
    // p0 außerhalb des Sockels wird geklammert statt zu werfen
    expect(pModel(0, 301, sigma, muFromPrior(0.05, sigma, 301, 0.14), 0.14)).toBeCloseTo(0.14, 4);
  });
});

describe('averageRate / sigmaEff / pModelBps (Standardparameter, Fit 04.09.2026)', () => {
  it('Ø-Rate seit Start: 12.000 Punkte nach 241 s = 49,79 Pkt/s; zu Beginn Division durch mindestens 1 s', () => {
    expect(averageRate(8_000, 4_000, 60, 301)).toBeCloseTo(12_000 / 241, 9);
    expect(averageRate(10, 0, 301, 301)).toBe(10);
  });
  it('σ_eff skaliert mit √rate und hält die Untergrenze 0,5', () => {
    expect(sigmaEff(DEFAULT_MODEL, 49.79)).toBeCloseTo(2.5 * Math.sqrt(49.79), 9);
    expect(sigmaEff(DEFAULT_MODEL, 0)).toBeCloseTo(2.5 * Math.sqrt(0.5), 9);
  });
  it('Sockel hängt von der Restzeit ab: 12 % am Ende, 17 % zur Halbzeit, 22 % zu Beginn', () => {
    expect(floorAt(DEFAULT_MODEL, 0)).toBeCloseTo(0.12, 9);
    expect(floorAt(DEFAULT_MODEL, 150.5)).toBeCloseTo(0.17, 9);
    expect(floorAt(DEFAULT_MODEL, 301)).toBeCloseTo(0.22, 9);
    expect(floorAt(DEFAULT_MODEL, 999)).toBeCloseTo(0.22, 9); // über T geklammert
  });
  it('8.000 vs 4.000 bei 60 s: praktisch entschieden ⇒ Sockel 1 − f(60) = 86 %', () => {
    // σ_eff = 2,5·√49,79 = 17,64; z = 4000 / (17,64·√60) = 29 ⇒ Φ ≈ 1; f(60) = 0,12 + 0,1·60/301 = 0,13993
    // p = 0,13993 + (1 − 2·0,13993) = 0,86007 ⇒ 8601
    const rate = averageRate(8_000, 4_000, 60, 301);
    expect(pModelBps({ scoreA: 8_000, scoreB: 4_000, tauS: 60, ratePerS: rate, p0: 0.5 })).toBe(8_601);
  });
  it('1.000 vs 800 bei 120 s: klarer Vorteil ⇒ ≈ 83 %', () => {
    // Ø-Rate = 1800/181 = 9,945; σ_eff = 2,5·√9,945 = 7,884; z = 200/(7,884·√120) = 2,316; Φ(2,316) = 0,9897
    // f(120) = 0,12 + 0,1·120/301 = 0,1599 ⇒ p = 0,1599 + 0,6802·0,9897 = 0,8331
    const rate = averageRate(1_000, 800, 120, 301);
    const bps = pModelBps({ scoreA: 1_000, scoreB: 800, tauS: 120, ratePerS: rate, p0: 0.5 });
    expect(bps).toBeGreaterThanOrEqual(8_326);
    expect(bps).toBeLessThanOrEqual(8_336);
  });
  it('toBps rundet und klammert', () => {
    expect(toBps(0.5)).toBe(5_000);
    expect(toBps(0.99999)).toBe(9_900);
    expect(toBps(0)).toBe(100);
  });
});
