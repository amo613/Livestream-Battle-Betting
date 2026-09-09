import { describe, expect, it } from "vitest";
import { DISCOVERY_ZERO_SCANS, ORACLE_MIN_REQUESTS, RPC429_PER_5MIN, emptyAlertState, emptyOracle, evaluate, healthText, type OpsSample } from "./alerts.ts";

const base: OpsSample = { t: 0, scanRuns: 0, roomsSeen: 150, rpc429: 0, ticksSent: 0, openMarkets: 10, feedRequests5m: 15, feedErrors5m: 0, feedLastError: null, oracle: emptyOracle() };
const run = (samples: Partial<OpsSample>[]) => {
  let state = emptyAlertState();
  const out: string[][] = [];
  samples.forEach((s, i) => {
    const r = evaluate(state, { ...base, t: i * 60_000, scanRuns: i + 1, ticksSent: (i + 1) * 5, ...s });
    state = r.state;
    out.push(r.messages);
  });
  return { state, out };
};

describe("ops alerts", () => {
  it("Discovery: erst nach 3 Scans ohne Rooms, Entwarnung beim nächsten Scan mit Rooms", () => {
    const { out } = run([{}, { roomsSeen: 0 }, { roomsSeen: 0 }, { roomsSeen: 0 }, { roomsSeen: 120 }]);
    expect(out[1]).toEqual([]);
    expect(out[2]).toEqual([]);
    expect(out[3]?.[0]).toMatch(/Discovery: 3 scans/);
    expect(out[4]?.[0]).toMatch(/Discovery back: 120 rooms/);
    expect(DISCOVERY_ZERO_SCANS).toBe(3);
  });
  it("429: Zuwachs über 5 Minuten, keine Wiederholung solange aktiv", () => {
    const { out } = run([{ rpc429: 0 }, { rpc429: 10 }, { rpc429: 25 }, { rpc429: 40 }, { rpc429: 41 }, { rpc429: 41 }, { rpc429: 41 }, { rpc429: 41 }]);
    expect(out[2]?.[0]).toMatch(new RegExp(`25 × 429 .*limit ${RPC429_PER_5MIN}`));
    expect(out[3]).toEqual([]); // bleibt aktiv, kein zweiter Alarm
    expect(out.flat().filter((m) => m.includes("back to normal"))).toHaveLength(1);
  });
  it("Ticks: offene Märkte ohne Sends 2 Minuten ⇒ Alarm; ohne offene Märkte nie", () => {
    const { out } = run([{ ticksSent: 5 }, { ticksSent: 5 }, { ticksSent: 5 }]);
    expect(out[2]?.[0]).toMatch(/no tick applied for 2 min/);
    const none = run([{ ticksSent: 5, openMarkets: 0 }, { ticksSent: 5, openMarkets: 0 }, { ticksSent: 5, openMarkets: 0 }]);
    expect(none.out.flat()).toEqual([]);
  });
  it("Feed: ab 50 % Fehlern bei mindestens 5 Requests", () => {
    const { out } = run([{ feedRequests5m: 10, feedErrors5m: 4 }, { feedRequests5m: 10, feedErrors5m: 6, feedLastError: "http_403" }, { feedRequests5m: 10, feedErrors5m: 0 }]);
    expect(out[0]).toEqual([]);
    expect(out[1]?.[0]).toMatch(/6\/10 requests failed.*http_403/);
    expect(out[2]?.[0]).toMatch(/Feed: errors cleared/);
  });
  it("Oracle: ab 5 % Fehlern bei mindestens 20 Anfragen in 5 min, Entwarnung darunter; Health-Text zeigt die Stufen", () => {
    const o = (requests5m: number, errors5m: number, lastError: string | null = null) => ({ ...emptyOracle(), requests5m, errors5m, lastError });
    const { out } = run([{ oracle: o(19, 19, "http_403") }, { oracle: o(100, 6, "http_403") }, { oracle: o(100, 4) }]);
    expect(out[0]).toEqual([]); // unter der Mindestmenge
    expect(out[1]?.[0]).toMatch(/Oracle: 6\/100 room\/battle requests failed.*http_403/);
    expect(out[2]?.[0]).toMatch(/Oracle: error rate back under 5 %/);
    expect(ORACLE_MIN_REQUESTS).toBe(20);
    const sample = { ...base, oracle: { ...o(300, 1), tiers: { ...emptyOracle().tiers, "250": { requests: 120, errors: 1, p50: 262, p95: 340 } } } };
    const text = healthText(sample, 12, 3700, []);
    expect(text).toContain("Oracle 5 min: 300 requests, 1 errors");
    expect(text).toContain("250 ms: 120 req, 1 err, p50 262 ms, p95 340 ms");
    expect(text).not.toContain("2000 ms:"); // Stufen ohne Anfragen bleiben weg
  });
});
