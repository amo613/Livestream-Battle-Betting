// Fair-Value-Modell (PLAN.md §3.1): Score-Differenz als Brownsche Bewegung mit Comeback-Sockel.
// p_model = f + (1 − 2f)·Φ((lead + μ·τ) / (σ_eff·√τ)). Off-chain in Fließkomma; Ergebnis als bps.
//
// Kalibriert am 05.09.2026 auf 3.546 aufgezeichneten 1v1-Battles (15.830 Stichproben, 20 % Holdout):
// ein Vorsprung ist viel klebriger als ein reiner Random Walk (σ0 2,5 statt 57), aber ein Teil der Battles
// kippt trotzdem, egal wie groß der Vorsprung (Geschenk-Schub in den letzten Sekunden). Der Sockel hängt von
// der Restzeit ab: 12 % am Ende, 22 % zu Beginn (früh kippen mehr Battles). Log-Loss auf dem Holdout 0,5027
// statt 0,5098 (fester Sockel 14 %, σ0 8 vom 04.09.) und 0,693 (Basis 50 %). Neu fitten: apps/engine/scripts/calibrate.ts.
import { BATTLE_T } from './cpmm.ts';

/** Standardnormalverteilung Φ(x) über erf (Abramowitz-Stegun 7.1.26, |Fehler| < 1,5e-7). */
export const phi = (x: number): number => {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erf = 1 - poly * Math.exp(-z * z);
  const p = 0.5 * (1 + erf);
  return x >= 0 ? p : 1 - p;
};

/** Inverse Φ⁻¹(p) (Acklam-Approximation, rel. Fehler < 1,2e-9). */
export const phiInv = (p: number): number => {
  if (p <= 0 || p >= 1) throw new RangeError('p must be in (0,1)');
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425;
  let q: number;
  let r: number;
  if (p < pl) {
    q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
  }
  if (p <= 1 - pl) {
    q = p - 0.5;
    r = q * q;
    return ((((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q) / (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1);
  }
  q = Math.sqrt(-2 * Math.log(1 - p));
  return -(((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
};

export interface ModelParams {
  /** Volatilität in Punkten/√s bei einer Ø-Rate von 1 Punkt/s (Fit 05.09.2026: 2,5) */
  sigma0: number;
  /** Untergrenze der Ø-Rate (Punkte/s), damit σ_eff bei stillen Battles nicht 0 wird */
  rateFloor: number;
  tS: number;
  /** Comeback-Sockel f am Ende (τ = 0): p_model liegt immer in [f(τ), 1 − f(τ)] */
  comebackFloor: number;
  /** Zuschlag auf den Sockel pro voller Restzeit: f(τ) = comebackFloor + comebackSlope·τ/T. Früh im Battle kippt mehr. */
  comebackSlope: number;
}

export const DEFAULT_MODEL: ModelParams = { sigma0: 2.5, rateFloor: 0.5, tS: BATTLE_T, comebackFloor: 0.12, comebackSlope: 0.1 };

/** Sockel zur Restzeit τ. */
export const floorAt = (params: ModelParams, tauS: number): number => params.comebackFloor + params.comebackSlope * Math.min(1, Math.max(0, tauS / params.tS));

/** Ø-Punkte-Rate seit Battle-Start (beide Seiten), Punkte/s. Stabiler als ein 30-s-Fenster (Fit 04.09.2026). */
export const averageRate = (scoreA: number, scoreB: number, tauS: number, tS: number): number => (scoreA + scoreB) / Math.max(1, tS - tauS);

/** σ_eff = σ0·√(rate) mit Untergrenze. */
export const sigmaEff = (params: ModelParams, ratePerS: number): number => params.sigma0 * Math.sqrt(Math.max(ratePerS, params.rateFloor));

const EPS = 1e-6;

/** Drift μ aus dem Prior p0, sodass p_model bei τ = T (ohne Vorsprung) genau p0 ergibt; p0 wird in den Sockel geklammert. */
export const muFromPrior = (p0: number, sigma: number, tS: number, floor = 0): number => {
  const core = (Math.min(1 - floor - EPS, Math.max(floor + EPS, p0)) - floor) / (1 - 2 * floor);
  return (sigma * phiInv(core)) / Math.sqrt(tS);
};

/** Siegwahrscheinlichkeit von A als Zahl in (0,1). tauS ≤ 0 ⇒ Ergebnis aus dem Vorsprung. */
export const pModel = (lead: number, tauS: number, sigma: number, mu = 0, floor = 0): number => {
  if (tauS <= 0) return lead > 0 ? 0.99 : lead < 0 ? 0.01 : 0.5;
  const z = (lead + mu * tauS) / (sigma * Math.sqrt(tauS));
  return Math.min(0.99, Math.max(0.01, floor + (1 - 2 * floor) * phi(z)));
};

export const toBps = (p: number): number => Math.round(Math.min(0.99, Math.max(0.01, p)) * 10_000);

/** Komplettes p_model in bps für einen Tick. ratePerS = averageRate(…) des Ticks. */
export const pModelBps = (input: {
  scoreA: number;
  scoreB: number;
  tauS: number;
  ratePerS: number;
  p0: number;
  params?: ModelParams;
}): number => {
  const params = input.params ?? DEFAULT_MODEL;
  const sigma = sigmaEff(params, input.ratePerS);
  const mu = input.p0 === 0.5 ? 0 : muFromPrior(input.p0, sigma, params.tS, floorAt(params, params.tS));
  return toBps(pModel(input.scoreA - input.scoreB, input.tauS, sigma, mu, floorAt(params, input.tauS)));
};
