// Oracle-Beobachtung für /health und den Bot (PLAN.md §2 Schritt 3): room_info + battle_info der letzten 5 min, gesamt und je
// Poll-Stufe (Metrik-Namen `room_info@2000`, `battle_info@250` …, siehe adapters/tiktok.ts).
import type { OracleSample, OracleTier } from "../ops/alerts.ts";
import { emptyOracle } from "../ops/alerts.ts";

type EndpointSnap = { last5min: { count: number; errors: number; p50: number | null; p95: number | null }; lastError: string | null; lastErrorAt: number | null };

export const oracleSample = (endpoints: Record<string, EndpointSnap | undefined>): OracleSample => {
  const o = emptyOracle();
  let lastAt = 0;
  for (const name of ["room_info", "battle_info"]) {
    const e = endpoints[name];
    if (!e) continue;
    o.requests5m += e.last5min.count;
    o.errors5m += e.last5min.errors;
    if (e.lastError && (e.lastErrorAt ?? 0) > lastAt) {
      lastAt = e.lastErrorAt ?? 0;
      o.lastError = e.lastError;
    }
    for (const tier of Object.keys(o.tiers) as (keyof OracleSample["tiers"])[]) {
      const t = endpoints[`${name}@${tier}`];
      if (!t) continue;
      const cur: OracleTier = o.tiers[tier];
      // p50/p95 über beide Endpunkte: der größere Wert, damit der langsamere Endpunkt sichtbar bleibt
      o.tiers[tier] = { requests: cur.requests + t.last5min.count, errors: cur.errors + t.last5min.errors, p50: Math.max(cur.p50 ?? 0, t.last5min.p50 ?? 0) || null, p95: Math.max(cur.p95 ?? 0, t.last5min.p95 ?? 0) || null };
    }
  }
  return o;
};
