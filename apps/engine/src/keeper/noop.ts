// Keeper ohne Chain: loggt jede Entscheidung und liefert deterministische Fake-Pubkeys/-Signaturen.
import type { BattleSummary, TickPayload, VoidReason } from "@cbm/domain/types";
import * as metrics from "../oracle/metrics.ts";
import type { Keeper } from "./types.ts";

const log = (what: string, detail: Record<string, unknown>) => {
  metrics.inc(`keeper_${what}`);
  console.log(`[${new Date().toISOString().slice(11, 19)}] keeper.${what} ${JSON.stringify(detail)}`);
};

export class NoopKeeper implements Keeper {
  async fetchMarkets() {
    return [];
  }
  async openMarket(battle: BattleSummary, p0Bps: number, l0: bigint) {
    const pubkey = `noop-market-${battle.battleId}`;
    log("open", { battleId: battle.battleId, a: battle.creatorA.displayId, b: battle.creatorB.displayId, p0Bps, l0: l0.toString(), pubkey });
    return pubkey;
  }
  async postTick(battleId: string, tick: TickPayload) {
    log("tick", { battleId, tickId: tick.tickId.toString(), tauS: tick.tauS, pModelBps: tick.pModelBps, scoreA: tick.scoreA.toString(), scoreB: tick.scoreB.toString() });
  }
  async suspend(battleId: string) {
    log("suspend", { battleId });
  }
  async resume(battleId: string) {
    log("resume", { battleId });
  }
  async resolve(battleId: string, winner: "A" | "B", scoreA: number, scoreB: number, endMs: number) {
    log("resolve", { battleId, winner, scoreA, scoreB, endMs });
    return { kind: "resolved" as const, signature: `noop-resolve-${battleId}` };
  }
  async voidMarket(battleId: string, reason: VoidReason) {
    log("void", { battleId, reason });
    return `noop-void-${battleId}`;
  }
  async crankClaims(battleId: string) {
    log("crank", { battleId });
  }
  stats() {
    return "noop keeper: no RPC";
  }
  async drain() {}
}
