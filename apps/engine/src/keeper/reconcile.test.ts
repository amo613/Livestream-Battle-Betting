import { describe, expect, it, vi } from "vitest";
import { RECONCILE_GRACE_MS, RECONCILE_LIMIT, reconcileOpenRows } from "./reconcile.ts";

const NOW = 1_800_000_000_000;

describe("reconcileOpenRows", () => {
  it("fragt Zeilen älter als 10 min ab (höchstens 20) und spielt alle Signaturen jedes Kontos durch die Ingest-Funktion", async () => {
    const staleOpenRows = vi.fn(async () => [{ battleId: "1", pubkey: "P1" }, { battleId: "2", pubkey: "P2" }]);
    const signaturesOf = vi.fn(async (p: string) => (p === "P1" ? ["s1a", "s1b"] : ["s2a"]));
    const ingest = vi.fn(async (_sig: string) => ({}));
    const r = await reconcileOpenRows({ staleOpenRows, signaturesOf, ingest, nowMs: () => NOW });
    expect(staleOpenRows).toHaveBeenCalledWith(NOW - RECONCILE_GRACE_MS, RECONCILE_LIMIT);
    expect(ingest.mock.calls.map((c) => c[0])).toEqual(["s1a", "s1b", "s2a"]);
    expect(r).toEqual({ rows: 2, replayed: 3, failed: [] });
  });
  it("ein Fehler bei einem Konto stoppt die anderen nicht und wird gezählt; ohne Zeilen kein RPC", async () => {
    const signaturesOf = vi.fn(async (p: string) => { if (p === "P1") throw new Error("429"); return ["s2"]; });
    const ingest = vi.fn(async (_sig: string) => ({}));
    const r = await reconcileOpenRows({ staleOpenRows: async () => [{ battleId: "1", pubkey: "P1" }, { battleId: "2", pubkey: "P2" }], signaturesOf, ingest, nowMs: () => NOW });
    expect(r).toMatchObject({ rows: 2, replayed: 1, failed: [{ battleId: "1", error: "429" }] });
    const none = await reconcileOpenRows({ staleOpenRows: async () => [], signaturesOf, ingest, nowMs: () => NOW });
    expect(none).toEqual({ rows: 0, replayed: 0, failed: [] });
    expect(signaturesOf).toHaveBeenCalledTimes(2);
  });
});
