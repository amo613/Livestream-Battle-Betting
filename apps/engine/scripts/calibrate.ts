// Kalibrierung des Fair-Value-Modells (PLAN.md §3.4) auf den Ticks in der Datenbank (Tabellen battles + ticks,
// nur aufgelöste 1v1-Battles mit Markt): σ0, Comeback-Sockel f (Ende) und Sockel-Steigung s (f(τ) = f + s·τ/T)
// per Log-Loss fitten, 20 % Holdout je Battle, Kalibrier-Buckets je Restzeit. Ausgabe nur auf der Konsole.
//   npx tsx apps/engine/scripts/calibrate.ts
// Hinweis: ticks werden nach 30 Tagen gelöscht (main.ts RETENTION_MS); der Fit sieht also die letzten 30 Tage.
import { asc, eq, inArray } from "drizzle-orm";
import { db, pool } from "@cbm/db/client";
import { battles, ticks } from "@cbm/db/schema";
import { DEFAULT_MODEL, averageRate, pModelBps, type ModelParams } from "@cbm/domain/pricing/model";

const TAUS = [240, 180, 120, 60, 30];
const SIGMAS = [...Array.from({ length: 23 }, (_, i) => 1 + i * 0.5), ...Array.from({ length: 12 }, (_, i) => 13 + i * 4)]; // 1..12 fein, 13..57 grob
const FLOORS = [0, 0.06, 0.08, 0.1, 0.11, 0.12, 0.13, 0.14, 0.15, 0.16, 0.18, 0.2];
const SLOPES = [0, 0.02, 0.04, 0.06, 0.08, 0.1, 0.12, 0.15];

interface Sample {
  battleId: string;
  tauS: number;
  scoreA: number;
  scoreB: number;
  ratePerS: number;
  aWon: boolean;
}

const resolved = await db
  .select({ battleId: battles.battleId, startMs: battles.startMs, durationS: battles.durationS, winner: battles.winner })
  .from(battles)
  .where(eq(battles.status, "resolved"));
const usable = resolved.filter((b) => b.startMs && b.durationS && (b.winner === "A" || b.winner === "B"));
const all: Sample[] = [];
for (let i = 0; i < usable.length; i += 200) {
  const chunk = usable.slice(i, i + 200);
  const rows = await db
    .select({ battleId: ticks.battleId, t: ticks.t, scoreA: ticks.scoreA, scoreB: ticks.scoreB })
    .from(ticks)
    .where(inArray(ticks.battleId, chunk.map((b) => b.battleId)))
    .orderBy(asc(ticks.battleId), asc(ticks.t));
  for (const b of chunk) {
    const points = rows.filter((r) => r.battleId === b.battleId);
    const end = b.startMs! + b.durationS! * 1000;
    let next = 0;
    for (let k = 0; k < points.length; k++) {
      const tau = (end - points[k]!.t) / 1000;
      // letzter Punkt mit τ ≥ Ziel: sobald τ darunter fällt, den Vorgänger nehmen
      while (next < TAUS.length && tau < TAUS[next]!) {
        const prev = points[k - 1];
        if (prev) {
          const tauPrev = (end - prev.t) / 1000;
          all.push({ battleId: b.battleId, tauS: TAUS[next]!, scoreA: prev.scoreA, scoreB: prev.scoreB, ratePerS: averageRate(prev.scoreA, prev.scoreB, tauPrev, b.durationS!), aWon: b.winner === "A" });
        }
        next++;
      }
    }
  }
}
await pool.end();

const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const train = all.filter((s) => hash(s.battleId) % 5 !== 0);
const test = all.filter((s) => hash(s.battleId) % 5 === 0);
const battleCount = new Set(all.map((s) => s.battleId)).size;

const p = (s: Sample, params: ModelParams) => pModelBps({ ...s, p0: 0.5, params }) / 10_000;
const logLoss = (set: Sample[], params: ModelParams) => set.reduce((acc, s) => acc - Math.log(s.aWon ? p(s, params) : 1 - p(s, params)), 0) / (set.length || 1);
const withParams = (sigma0: number, comebackFloor: number, comebackSlope: number): ModelParams => ({ ...DEFAULT_MODEL, sigma0, comebackFloor, comebackSlope });

let best = { sigma0: DEFAULT_MODEL.sigma0, comebackFloor: DEFAULT_MODEL.comebackFloor, comebackSlope: DEFAULT_MODEL.comebackSlope, train: Infinity };
for (const sigma0 of SIGMAS) for (const comebackSlope of SLOPES) {
  for (const comebackFloor of FLOORS) {
    const ll = logLoss(train, withParams(sigma0, comebackFloor, comebackSlope));
    if (ll < best.train) best = { sigma0, comebackFloor, comebackSlope, train: ll };
  }
}
const fitted = withParams(best.sigma0, best.comebackFloor, best.comebackSlope);

const bucketsOf = (set: Sample[]) => {
  const centers = [10, 30, 50, 70, 90];
  return centers.map((center) => {
    const inB = set.filter((s) => Math.abs(p(s, fitted) * 100 - center) <= 10);
    const predicted = inB.reduce((a, s) => a + p(s, fitted), 0) / (inB.length || 1);
    const realized = inB.filter((s) => s.aWon).length / (inB.length || 1);
    return { center, n: inB.length, predictedPct: +(predicted * 100).toFixed(1), realizedPct: +(realized * 100).toFixed(1) };
  });
};

console.log(`Battles ${battleCount}, Samples ${all.length} (τ = ${TAUS.join("/")} s), Holdout ${test.length}`);
console.log(
  `Fit: σ0 = ${best.sigma0}, Sockel f = ${best.comebackFloor}, Steigung s = ${best.comebackSlope} · Log-Loss train ${best.train.toFixed(4)}, test ${logLoss(test, fitted).toFixed(4)} (DEFAULT_MODEL σ0=${DEFAULT_MODEL.sigma0}/f=${DEFAULT_MODEL.comebackFloor}/s=${DEFAULT_MODEL.comebackSlope}: ${logLoss(test, DEFAULT_MODEL).toFixed(4)}, Basis 50 %: ${Math.log(2).toFixed(4)})`,
);
console.log("\nBucket  n     vorhergesagt  realisiert  Δ");
for (const b of bucketsOf(all)) console.log(`${String(b.center).padEnd(7)} ${String(b.n).padEnd(5)} ${String(b.predictedPct).padEnd(13)} ${String(b.realizedPct).padEnd(11)} ${(b.realizedPct - b.predictedPct).toFixed(1)}`);
console.log("\nτ → Bucket (vorhergesagt→realisiert, n)");
for (const tauS of TAUS) console.log(String(tauS).padEnd(4), bucketsOf(all.filter((s) => s.tauS === tauS)).map((b) => `${b.center}: ${b.predictedPct.toFixed(0)}→${b.realizedPct.toFixed(0)} (${b.n})`).join("  "));
