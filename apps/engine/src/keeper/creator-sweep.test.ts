import { describe, expect, it, vi } from "vitest";
import { CREATOR_EXPIRY_S } from "@cbm/domain/program/constants";
import { msUntilUtcHour, runCreatorSweep } from "./creator-sweep.ts";

const NOW_S = 1_800_000_000;

describe("creator sweep job", () => {
  it("liest Konten und Kontostände, sendet nur die fälligen, zählt Ergebnis und Fehler", async () => {
    const accounts = [
      { tiktokUserId: 1n, lastAccrualTs: NOW_S - CREATOR_EXPIRY_S - 10 }, // fällig, Guthaben
      { tiktokUserId: 2n, lastAccrualTs: NOW_S - CREATOR_EXPIRY_S - 10 }, // fällig, aber Guthaben 0
      { tiktokUserId: 3n, lastAccrualTs: NOW_S - 100 }, // frisch
      { tiktokUserId: 4n, lastAccrualTs: NOW_S - CREATOR_EXPIRY_S - 999 }, // fällig, Sweep scheitert
    ];
    const sweep = vi.fn(async (ids: bigint[]) => ({ swept: ids.filter((i) => i !== 4n), failed: [{ tiktokUserId: 4n, error: "Error Code: NothingToClaim." }], signatures: ["sig1"] }));
    const fetchBalances = vi.fn(async () => new Map<bigint, bigint>([[1n, 500n], [2n, 0n], [3n, 9n], [4n, 7n]]));
    const r = await runCreatorSweep({ fetchAccounts: async () => accounts, fetchBalances, sweep, nowS: () => NOW_S });
    expect(fetchBalances).toHaveBeenCalledWith([1n, 2n, 3n, 4n]);
    expect(r.due).toEqual([1n, 4n]);
    expect(sweep).toHaveBeenCalledWith([1n, 4n]);
    expect(r).toMatchObject({ checked: 4, swept: [1n], failed: [{ tiktokUserId: 4n }], signatures: ["sig1"] });
  });
  it("nichts fällig ⇒ kein Send; keine Konten ⇒ keine Kontostand-Abfrage", async () => {
    const sweep = vi.fn();
    const fetchBalances = vi.fn(async () => new Map([[1n, 1n]]));
    const r = await runCreatorSweep({ fetchAccounts: async () => [{ tiktokUserId: 1n, lastAccrualTs: NOW_S - 5 }], fetchBalances, sweep, nowS: () => NOW_S });
    expect(r).toMatchObject({ checked: 1, due: [], swept: [] });
    expect(sweep).not.toHaveBeenCalled();
    const empty = await runCreatorSweep({ fetchAccounts: async () => [], fetchBalances, sweep, nowS: () => NOW_S });
    expect(empty.checked).toBe(0);
    expect(fetchBalances).toHaveBeenCalledTimes(1);
  });
  it("Tageslauf um 03:00 UTC: vor 03:00 heute, danach morgen", () => {
    const at = (h: number, m = 0) => Date.UTC(2026, 8, 11, h, m);
    expect(msUntilUtcHour(at(1), 3)).toBe(2 * 3_600_000);
    expect(msUntilUtcHour(at(3), 3)).toBe(24 * 3_600_000);
    expect(msUntilUtcHour(at(22, 30), 3)).toBe(4.5 * 3_600_000);
  });
});
