import { describe, expect, it } from "vitest";
import { oracleSample } from "./health.ts";

const ep = (count: number, errors: number, p50: number | null, p95: number | null, lastError: string | null = null, lastErrorAt: number | null = null) => ({ last5min: { count, errors, p50, p95 }, lastError, lastErrorAt });

describe("oracleSample", () => {
  it("summiert room_info und battle_info, je Stufe getrennt, jüngster Fehler gewinnt", () => {
    const o = oracleSample({
      room_info: ep(200, 2, 250, 330, "http_403", 10),
      battle_info: ep(200, 1, 240, 300, "timeout", 20),
      "room_info@2000": ep(80, 0, 250, 320),
      "battle_info@2000": ep(80, 0, 230, 290),
      "room_info@250": ep(120, 2, 262, 340),
      "battle_info@250": ep(120, 1, 255, 335),
      feed: ep(15, 0, 800, 900),
    });
    expect(o.requests5m).toBe(400);
    expect(o.errors5m).toBe(3);
    expect(o.lastError).toBe("timeout");
    expect(o.tiers["2000"]).toEqual({ requests: 160, errors: 0, p50: 250, p95: 320 });
    expect(o.tiers["250"]).toEqual({ requests: 240, errors: 3, p50: 262, p95: 340 });
    expect(o.tiers["500"]).toEqual({ requests: 0, errors: 0, p50: null, p95: null });
  });
  it("ohne Metriken: leere Probe", () => {
    expect(oracleSample({})).toMatchObject({ requests5m: 0, errors5m: 0, lastError: null });
  });
});
