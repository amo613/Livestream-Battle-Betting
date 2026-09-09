// Alert-Regeln des Ops-Bots als reine Funktion über Minuten-Proben: jede Regel hat einen Zustand (aktiv/inaktiv),
// eine Nachricht beim Eintreten und eine bei Entwarnung. Kein Spam: solange aktiv, keine Wiederholung.

/** Eine Probe pro Minute, aus scanState, metrics und dem Market-Service zusammengestellt (ops/index.ts). */
export interface OpsSample {
  t: number;
  scanRuns: number;
  roomsSeen: number;
  /** kumulative Zähler seit Engine-Start */
  rpc429: number;
  ticksSent: number;
  openMarkets: number;
  /** Feed-Endpunkt der letzten 5 Minuten */
  feedRequests5m: number;
  feedErrors5m: number;
  feedLastError: string | null;
  /** Oracle-Polling (room_info + battle_info) der letzten 5 Minuten, je Stufe und gesamt */
  oracle: OracleSample;
}

export interface OracleTier {
  requests: number;
  errors: number;
  p50: number | null;
  p95: number | null;
}

export interface OracleSample {
  requests5m: number;
  errors5m: number;
  lastError: string | null;
  tiers: Record<"2000" | "500" | "250", OracleTier>;
}

export const emptyOracle = (): OracleSample => ({ requests5m: 0, errors5m: 0, lastError: null, tiers: { "2000": { requests: 0, errors: 0, p50: null, p95: null }, "500": { requests: 0, errors: 0, p50: null, p95: null }, "250": { requests: 0, errors: 0, p50: null, p95: null } } });

export type AlertKey = "discovery" | "rpc429" | "ticks" | "feed" | "oracle";

export interface AlertState {
  active: Record<AlertKey, boolean>;
  /** letzte Proben, neueste zuletzt */
  samples: OpsSample[];
}

export const emptyAlertState = (): AlertState => ({ active: { discovery: false, rpc429: false, ticks: false, feed: false, oracle: false }, samples: [] });

const KEEP = 6;
export const DISCOVERY_ZERO_SCANS = 3;
export const RPC429_PER_5MIN = 20;
export const TICKS_SILENT_MIN = 2;
export const FEED_ERROR_RATE = 0.5;
/** Oracle-Polling: ab dieser Fehlerquote (mindestens ORACLE_MIN_REQUESTS in 5 min) Alarm, Beobachtung für die Staffelung (§2). */
export const ORACLE_ERROR_RATE = 0.05;
export const ORACLE_MIN_REQUESTS = 20;

const fmt = (n: number) => n.toLocaleString("en-US");

/** Neue Probe einarbeiten; liefert den neuen Zustand und die zu sendenden Nachrichten. */
export const evaluate = (state: AlertState, sample: OpsSample): { state: AlertState; messages: string[] } => {
  const samples = [...state.samples, sample].slice(-KEEP);
  const active = { ...state.active };
  const messages: string[] = [];
  const flip = (key: AlertKey, on: boolean, onText: string, offText: string) => {
    if (on && !active[key]) messages.push(`🔴 ${onText}`);
    if (!on && active[key]) messages.push(`🟢 ${offText}`);
    active[key] = on;
  };

  // Discovery: die letzten N Proben hatten jeweils einen neuen Scan und 0 Rooms
  const last = samples.slice(-(DISCOVERY_ZERO_SCANS + 1));
  const zeroScans =
    last.length === DISCOVERY_ZERO_SCANS + 1 &&
    last.slice(1).every((s, i) => s.scanRuns > last[i]!.scanRuns && s.roomsSeen === 0);
  flip("discovery", zeroScans, `Discovery: ${DISCOVERY_ZERO_SCANS} scans in a row with 0 rooms. Proxy or TikTok feed is down.`, `Discovery back: ${fmt(sample.roomsSeen)} rooms in the last scan.`);

  // 429: Zuwachs über die letzten 5 Proben
  const five = samples.slice(-6);
  const d429 = five.length >= 2 ? five[five.length - 1]!.rpc429 - five[0]!.rpc429 : 0;
  flip("rpc429", d429 > RPC429_PER_5MIN, `Keeper: ${fmt(d429)} × 429 from Helius in 5 min (limit ${RPC429_PER_5MIN}). Settlement sends fall back to the next key.`, `Keeper: 429 rate back to normal (${fmt(d429)} in 5 min).`);

  // Ticks: offene Märkte, aber seit N Minuten kein gesendeter Tick
  const win = samples.slice(-(TICKS_SILENT_MIN + 1));
  const silent =
    sample.openMarkets > 0 &&
    win.length === TICKS_SILENT_MIN + 1 &&
    win[win.length - 1]!.ticksSent === win[0]!.ticksSent;
  flip("ticks", silent, `Oracle: ${sample.openMarkets} open markets but no tick applied for ${TICKS_SILENT_MIN} min.`, `Oracle: ticks flowing again.`);

  // Feed/Proxy: hohe Fehlerquote am Feed-Endpunkt
  const feedBad = sample.feedRequests5m >= 5 && sample.feedErrors5m / sample.feedRequests5m >= FEED_ERROR_RATE;
  flip("feed", feedBad, `Feed: ${sample.feedErrors5m}/${sample.feedRequests5m} requests failed in 5 min (${sample.feedLastError ?? "unknown"}). Check the Webshare proxy.`, `Feed: errors cleared.`);

  // Oracle: Fehlerquote von room_info + battle_info (TikTok könnte die Railway-IP drosseln, wenn die Schlussphase schneller pollt)
  const o = sample.oracle;
  const oracleBad = o.requests5m >= ORACLE_MIN_REQUESTS && o.errors5m / o.requests5m >= ORACLE_ERROR_RATE;
  flip("oracle", oracleBad, `Oracle: ${o.errors5m}/${fmt(o.requests5m)} room/battle requests failed in 5 min (${o.lastError ?? "unknown"}). TikTok may be throttling the engine IP.`, `Oracle: error rate back under ${ORACLE_ERROR_RATE * 100} %.`);

  return { state: { active, samples }, messages };
};

export const healthText = (s: OpsSample, battles: number, uptimeS: number, activeAlerts: AlertKey[]): string =>
  [
    `Engine up ${Math.floor(uptimeS / 3600)}h ${Math.floor((uptimeS % 3600) / 60)}m`,
    `Battles ${battles} · open markets ${s.openMarkets}`,
    `Last scan: ${fmt(s.roomsSeen)} rooms (${s.scanRuns} scans)`,
    `Ticks applied ${fmt(s.ticksSent)} · 429 total ${fmt(s.rpc429)}`,
    `Feed 5 min: ${s.feedRequests5m} requests, ${s.feedErrors5m} errors${s.feedLastError ? ` (${s.feedLastError})` : ""}`,
    `Oracle 5 min: ${fmt(s.oracle.requests5m)} requests, ${s.oracle.errors5m} errors${s.oracle.lastError ? ` (${s.oracle.lastError})` : ""}`,
    ...(Object.entries(s.oracle.tiers) as [string, OracleTier][]).filter(([, t]) => t.requests > 0).map(([tier, t]) => `  ${tier} ms: ${fmt(t.requests)} req, ${t.errors} err, p50 ${t.p50 ?? "-"} ms, p95 ${t.p95 ?? "-"} ms`),
    activeAlerts.length ? `Active alerts: ${activeAlerts.join(", ")}` : "No active alerts",
  ].join("\n");
