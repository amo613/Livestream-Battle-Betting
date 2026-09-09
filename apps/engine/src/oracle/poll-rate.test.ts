import { describe, expect, it } from "vitest";
import { POLL_MS, pollIntervalMs, pollTier } from "./poll-rate.ts";

describe("poll rate by remaining time", () => {
  it("2 s bis 60 s Restzeit, 500 ms darunter, 250 ms in den letzten 20 s; ohne Timing der Grundtakt", () => {
    expect(pollIntervalMs(null)).toBe(POLL_MS);
    expect(pollIntervalMs(300)).toBe(2000);
    expect(pollIntervalMs(61)).toBe(2000);
    expect(pollIntervalMs(60)).toBe(500);
    expect(pollIntervalMs(21)).toBe(500);
    expect(pollIntervalMs(20)).toBe(250);
    expect(pollIntervalMs(0)).toBe(250);
    expect(pollIntervalMs(-5)).toBe(250); // Ergebnisfenster nach dem Ende: weiter schnell, bis der Tracker abschließt
  });
  it("Metrik-Stufe folgt dem Intervall", () => {
    expect(pollTier(2000)).toBe("2000");
    expect(pollTier(500)).toBe("500");
    expect(pollTier(250)).toBe("250");
  });
});
