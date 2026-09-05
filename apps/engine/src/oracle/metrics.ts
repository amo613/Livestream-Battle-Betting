interface Bucket {
  count: number;
  errors: number;
  errorTypes: Record<string, number>;
  latencies: number[];
}

interface EndpointStats {
  total: number;
  errors: number;
  errorTypes: Record<string, number>;
  lastStatus: number | string | null;
  lastError: string | null;
  lastErrorAt: number | null;
  minutes: Map<number, Bucket>;
}

const endpoints = new Map<string, EndpointStats>();
const counters: Record<string, number> = {};

function ep(name: string): EndpointStats {
  let e = endpoints.get(name);
  if (!e) {
    e = { total: 0, errors: 0, errorTypes: {}, lastStatus: null, lastError: null, lastErrorAt: null, minutes: new Map() };
    endpoints.set(name, e);
  }
  return e;
}

export function record(endpoint: string, ok: boolean, ms: number, status: number | string, errType?: string) {
  const e = ep(endpoint);
  const minute = Math.floor(Date.now() / 60000);
  let b = e.minutes.get(minute);
  if (!b) {
    b = { count: 0, errors: 0, errorTypes: {}, latencies: [] };
    e.minutes.set(minute, b);
  }
  e.total++;
  b.count++;
  b.latencies.push(ms);
  e.lastStatus = status;
  if (!ok) {
    e.errors++;
    b.errors++;
    const k = errType || String(status);
    e.errorTypes[k] = (e.errorTypes[k] || 0) + 1;
    b.errorTypes[k] = (b.errorTypes[k] || 0) + 1;
    e.lastError = k;
    e.lastErrorAt = Date.now();
  }
  // nur die letzten 10 Minuten im Speicher halten
  for (const m of e.minutes.keys()) if (m < minute - 10) e.minutes.delete(m);
}

export function inc(name: string, by = 1) {
  counters[name] = (counters[name] || 0) + by;
}

function pct(arr: number[], p: number): number | null {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]!;
}

export function snapshot() {
  const now = Math.floor(Date.now() / 60000);
  const out: Record<string, unknown> = {};
  for (const [name, e] of endpoints) {
    const last5: number[] = [];
    let c5 = 0;
    let e5 = 0;
    for (let m = now - 4; m <= now; m++) {
      const b = e.minutes.get(m);
      if (b) {
        last5.push(...b.latencies);
        c5 += b.count;
        e5 += b.errors;
      }
    }
    const lastMin = e.minutes.get(now);
    out[name] = {
      total: e.total,
      errors: e.errors,
      errorRatePct: e.total ? +((100 * e.errors) / e.total).toFixed(2) : 0,
      errorTypes: e.errorTypes,
      lastStatus: e.lastStatus,
      lastError: e.lastError,
      lastErrorAt: e.lastErrorAt,
      perMinute: lastMin ? lastMin.count : 0,
      last5min: { count: c5, errors: e5, p50: pct(last5, 50), p95: pct(last5, 95) },
    };
  }
  return { endpoints: out, counters: { ...counters }, t: Date.now() };
}
