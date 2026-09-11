import { describe, expect, it } from "vitest";
import { CREATOR_EXPIRY_S } from "@cbm/domain/program/constants";
import { CRANK_GRACE_MS, CRANK_MAX_FAILURES, STALE_GRACE_MS, acrossLanes, expiredCreators, capReached, countRpc, isDueForCrank, isRateLimited, isStaleOpen, planCrank, planSweep, rpcMethodOf, rpcStatsText, type MarketClock, type RpcStats } from "./rules.ts";

const NOW = 1_800_000_000_000;
const m = (over: Partial<MarketClock>): MarketClock => ({ battleId: 1n, status: 0, startMs: NOW - 301_000, durationS: 301, finalizedTs: 0, ...over });

describe("keeper rules", () => {
  it("Sweep: nur fremde offene Märkte, deren Battle seit 2 min vorbei ist", () => {
    expect(isStaleOpen(m({}), false, NOW)).toBe(false); // gerade erst vorbei
    expect(isStaleOpen(m({}), false, NOW + STALE_GRACE_MS)).toBe(true);
    expect(isStaleOpen(m({}), true, NOW + STALE_GRACE_MS)).toBe(false); // eigener Markt: nie per Sweep
    expect(isStaleOpen(m({ status: 1 }), false, NOW + STALE_GRACE_MS)).toBe(true); // pausiert zählt als offen
    expect(isStaleOpen(m({ status: 2 }), false, NOW + STALE_GRACE_MS)).toBe(false);
  });
  it("Nachlauf: über finalizedTs (Void hat end_ms 0), erst nach 60 s, höchstens 3 Fehlversuche", () => {
    const fin = Math.floor(NOW / 1000);
    expect(isDueForCrank(m({ status: 3, finalizedTs: fin }), 0, NOW + CRANK_GRACE_MS - 1)).toBe(false);
    expect(isDueForCrank(m({ status: 3, finalizedTs: fin }), 0, NOW + CRANK_GRACE_MS)).toBe(true);
    expect(isDueForCrank(m({ status: 2, finalizedTs: fin }), CRANK_MAX_FAILURES - 1, NOW + CRANK_GRACE_MS)).toBe(true);
    expect(isDueForCrank(m({ status: 2, finalizedTs: fin }), CRANK_MAX_FAILURES, NOW + CRANK_GRACE_MS)).toBe(false);
    expect(isDueForCrank(m({ status: 3, finalizedTs: 0 }), 0, NOW + 999_999)).toBe(false); // ohne Zeitstempel nie „seit 1 min“
    expect(isDueForCrank(m({ status: 0, finalizedTs: fin }), 0, NOW + 999_999)).toBe(false);
  });
  it("Sweep-Plan: eigene bleiben, fremde laufende zählen als foreignOpen, fremde vorbei werden gevoidet", () => {
    const t = NOW + STALE_GRACE_MS;
    const mine = m({ battleId: 1n });
    const foreignRunning = m({ battleId: 2n, startMs: t - 10_000 });
    const foreignStale = m({ battleId: 3n });
    const plan = planSweep([mine, foreignRunning, foreignStale], new Set(["1"]), t);
    expect(plan.stale.map((x) => x.battleId)).toEqual([3n]);
    expect(plan.foreignOpen).toBe(1);
    expect(planSweep([mine], new Set(["1"]), t)).toEqual({ stale: [], foreignOpen: 0 });
  });
  it("Nachlauf-Plan: jeder Durchlauf zählt als Versuch, nach 3 Versuchen wird der Markt nicht mehr angefasst", () => {
    const fin = Math.floor(NOW / 1000);
    const failures = new Map<string, number>();
    const done = m({ battleId: 7n, status: 3, finalizedTs: fin });
    const fresh = m({ battleId: 8n, status: 2, finalizedTs: fin + 30 }); // erst in 30 s fällig
    const t = NOW + CRANK_GRACE_MS;
    expect(planCrank([done, fresh], failures, t).map((x) => x.battleId)).toEqual([7n]);
    expect(failures.get("8")).toBeUndefined(); // nicht fällig ⇒ kein Versuch gezählt
    expect(planCrank([done], failures, t)).toHaveLength(1);
    expect(planCrank([done], failures, t)).toHaveLength(1);
    expect(failures.get("7")).toBe(CRANK_MAX_FAILURES);
    expect(planCrank([done], failures, t + 3_600_000)).toEqual([]); // aufgegeben, auch Stunden später
    expect(planCrank([fresh], failures, t + 30_000)).toHaveLength(1); // der andere Markt läuft unabhängig
  });
  it("Sends über die Keys: 429 ⇒ nächster Key, anderer Fehler ⇒ sofort hoch, alle 429 ⇒ letzter 429", async () => {
    const lanes = ["key1", "key2", "key3"];
    const paused: string[] = [];
    const tried: string[] = [];
    const sig = await acrossLanes(
      lanes,
      async (l) => {
        tried.push(l);
        if (l === "key1") throw new Error("429 Too Many Requests");
        return `sig-${l}`;
      },
      isRateLimited,
      (l) => paused.push(l),
    );
    expect(sig).toBe("sig-key2");
    expect(tried).toEqual(["key1", "key2"]);
    expect(paused).toEqual(["key1"]);
    // Programmfehler: kein zweiter Key (sonst doppelte Sends)
    const tried2: string[] = [];
    await expect(
      acrossLanes(lanes, async (l) => {
        tried2.push(l);
        throw new Error("Error Code: MarketFinalized.");
      }, isRateLimited),
    ).rejects.toThrow(/MarketFinalized/);
    expect(tried2).toEqual(["key1"]);
    // alle drosseln ⇒ der letzte 429 kommt hoch
    await expect(
      acrossLanes(lanes, async () => {
        throw new Error('{"jsonrpc":"2.0","error":{"code":-32429,"message":"rate limited"}}');
      }, isRateLimited),
    ).rejects.toThrow(/rate limited/);
    expect(isRateLimited(new Error("Blockhash expired"))).toBe(false);
  });
  it("Deckel zählt eigene und fremde offene Märkte", () => {
    expect(capReached(20, 0, 28)).toBe(false);
    expect(capReached(20, 8, 28)).toBe(true);
    expect(capReached(0, 28, 28)).toBe(true);
  });
  it("RPC-Zähler: Methode aus dem Body, 429 und Fehler getrennt, Text sortiert nach Aufrufen", () => {
    expect(rpcMethodOf(JSON.stringify({ jsonrpc: "2.0", method: "sendTransaction", params: [] }))).toBe("sendTransaction");
    expect(rpcMethodOf(JSON.stringify([{ method: "getSignatureStatuses" }, { method: "x" }]))).toBe("getSignatureStatuses");
    expect(rpcMethodOf("nicht json")).toBe("unknown");
    const stats: RpcStats = {};
    countRpc(stats, "key1", "sendTransaction", "ok");
    countRpc(stats, "key1", "sendTransaction", "429");
    countRpc(stats, "key1", "getProgramAccounts", "error");
    countRpc(stats, "key2", "sendTransaction", "ok");
    expect(stats.key1!.sendTransaction).toEqual({ calls: 2, status429: 1, errors: 0 });
    expect(rpcStatsText(stats)).toBe("key1: 3 calls, 1 × 429\n  sendTransaction: 2 (429: 1)\n  getProgramAccounts: 1 (err: 1)\nkey2: 1 calls, 0 × 429\n  sendTransaction: 1");
    expect(rpcStatsText({})).toBe("no RPC calls yet");
  });
  it("Verfall: 180 Tage nach der letzten Gutschrift bei Guthaben > 0; 179 Tage, Guthaben 0 oder nie gutgeschrieben verfallen nicht", () => {
    const now = 1_800_000_000;
    const c = (id: bigint, lastAccrualTs: number) => ({ tiktokUserId: id, lastAccrualTs });
    const creators = [c(1n, now - CREATOR_EXPIRY_S), c(2n, now - CREATOR_EXPIRY_S + 1), c(3n, now - CREATOR_EXPIRY_S - 86_400), c(4n, 0), c(5n, now - 2 * CREATOR_EXPIRY_S)];
    const balances = new Map<bigint, bigint>([[1n, 10n], [2n, 10n], [3n, 0n], [4n, 10n], [5n, 1n]]);
    expect(expiredCreators(creators, balances, now).map((x) => x.tiktokUserId)).toEqual([1n, 5n]);
    expect(expiredCreators(creators, new Map(), now)).toEqual([]); // ohne Kontostände nichts
  });
});
