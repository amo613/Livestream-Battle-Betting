// Market-Lebenszyklus: hört auf den Tracker, entscheidet mit den Domänenregeln (open/suspend/resolve/void),
// ruft den Keeper, spiegelt den Markt (MarketMirror), schreibt ins Read-Model und pusht Battle-/Market-Records.
import { EventEmitter } from "node:events";
import { OPEN_MIN_TAU_S, shouldOpenMarket, type Settlement } from "@cbm/domain/rules/market";
import { priorFromRatings, updateElo } from "@cbm/domain/rating/elo";
import { toBps } from "@cbm/domain/pricing/model";
import type { BattleSummary, BattleTick, MarketState } from "@cbm/domain/types";
import type { DbPort } from "../adapters/db.ts";
import type { Keeper } from "../keeper/types.ts";
import * as metrics from "../oracle/metrics.ts";
import { creatorOf, decide, openFacts, rivalIdOf, scoresOf, statusOf, summaryOf, tauOfState } from "../oracle/resolver.ts";
import { trackerEvents } from "../oracle/tracker.ts";
import type { BattleState } from "../oracle/types.ts";
import { MarketMirror } from "./mirror.ts";

export type MarketServiceEvents = {
  battle: [BattleSummary];
  market: [MarketState];
  removed: [string];
};

interface Rec {
  state: BattleState;
  mirror: MarketMirror | null;
  settlement: Settlement;
  opening: boolean;
  skipMarket: boolean;
  closed: boolean;
}

export interface MarketServiceDeps {
  keeper: Keeper;
  db: DbPort;
  l0: bigint;
}

const SWEEP_MS = 5_000;
/** Spiegel-Abgleich mit der Chain: ein RPC-Aufruf für alle offenen Märkte. */
const RECONCILE_MS = 10_000;

export function startMarketService({ keeper, db, l0 }: MarketServiceDeps) {
  const events = new EventEmitter<MarketServiceEvents>();
  const recs = new Map<string, Rec>();

  const keep = <T,>(what: string, p: Promise<T>): Promise<T | undefined> =>
    p.catch((e: any) => {
      metrics.inc("keeper_errors");
      console.error(`keeper ${what}: ${e?.message || e}`);
      return undefined;
    });

  // slim: nur der letzte Verlaufspunkt geht per WS raus (der Client hängt ihn an); volle Verläufe nur im Snapshot und
  // über /api/battles/:id/history. Vorher gingen bis zu 400 Punkte je Tick an jeden Client.
  const pushBattle = (r: Rec, slim = false) => {
    const s = summaryOf(r.state, r.settlement);
    events.emit("battle", slim ? { ...s, history: s.history.slice(-1) } : s);
  };
  const pushMarket = (r: Rec, slim = false) => {
    if (!r.mirror) return;
    const m = r.mirror.snapshot();
    events.emit("market", slim ? { ...m, priceHistory: m.priceHistory.slice(-1) } : m);
  };

  const battleRow = (r: Rec) => {
    const b = r.state;
    const s = scoresOf(b);
    return {
      battleId: b.battleId,
      roomId: b.roomId,
      creatorA: b.hostUserId,
      creatorB: rivalIdOf(b),
      battleType: b.battleType,
      startMs: b.startTimeMs,
      endMs: b.endTimeMs,
      durationS: b.durationS,
      status: statusOf(b, r.settlement),
      winner: r.settlement.kind === "win" ? r.settlement.winner : null,
      voidReason: r.settlement.kind === "void" ? r.settlement.reason : null,
      finalScoreA: s.a,
      finalScoreB: s.b,
      detectedMs: b.detectedAt,
    };
  };

  const marketRow = (r: Rec) => {
    const m = r.mirror!;
    return {
      battleId: r.state.battleId,
      pubkey: m.pubkey,
      status: m.status,
      l0: m.l0,
      pOpen: toBps(m.p0),
      pLast: m.priceABps,
      winner: m.winner,
      voidReason: m.voidReason,
      resolvedTx: null as string | null,
      openedMs: m.priceHistory[0]?.t ?? Date.now(),
      updatedMs: Date.now(),
    };
  };

  const recOf = (b: BattleState): Rec => {
    let r = recs.get(b.battleId);
    if (!r) {
      r = { state: b, mirror: null, settlement: { kind: "pending" }, opening: false, skipMarket: false, closed: false };
      recs.set(b.battleId, r);
    }
    return r;
  };

  async function openMarket(r: Rec, tick: BattleTick) {
    r.opening = true;
    try {
      const b = r.state;
      const rival = rivalIdOf(b)!;
      const ratings = await db.ratings([b.hostUserId, rival]);
      const p0 = ratings ? priorFromRatings(ratings[0]!, ratings[1]!) : 0.5; // DB weg ⇒ neutraler Prior statt falscher Zahlen
      const summary = summaryOf(b, r.settlement);
      const pubkey = await keeper.openMarket(summary, toBps(p0), l0);
      r.mirror = new MarketMirror(b.battleId, pubkey, l0, p0, tick.tauS, tick.t);
      metrics.inc("markets_opened");
      void db.market(marketRow(r));
      void db.event("market_opened", b.battleId, { pubkey, p0Bps: toBps(p0), l0: l0.toString(), tauS: tick.tauS });
      pushMarket(r);
      // Battle wurde entschieden, während der Markt noch geöffnet wurde: sofort abschließen, sonst bleibt er offen
      if (r.settlement.kind !== "pending") void finalizeMarket(r, r.settlement);
    } catch (e: any) {
      metrics.inc("keeper_errors");
      console.error(`keeper open: ${e?.message || e}`);
      r.skipMarket = true;
    } finally {
      r.opening = false;
    }
  }

  async function finalizeMarket(r: Rec, s: Settlement) {
    const m = r.mirror!;
    const b = r.state;
    const sc = scoresOf(b);
    if (s.kind === "win") {
      const res = await keep("resolve", keeper.resolve(b.battleId, s.winner, sc.a, sc.b, b.endTimeMs ?? b.endedAt ?? Date.now()));
      if (res?.kind === "voided") {
        // Chain sagt Void (Resolve war nicht durchzubringen): das gilt, nicht das bekannte Ergebnis
        r.settlement = { kind: "void", reason: "unreachable" };
        m.void("unreachable");
        void db.market({ ...marketRow(r), resolvedTx: res.signature });
        void db.battle(battleRow(r));
        void keep("crank", keeper.crankClaims(b.battleId));
        metrics.inc("markets_void");
        void db.event("market_void", b.battleId, { reason: "unreachable", intendedWinner: s.winner });
        pushBattle(r);
        pushMarket(r);
        return;
      }
      m.resolve(s.winner);
      void db.market({ ...marketRow(r), resolvedTx: res?.signature ?? null });
      void keep("crank", keeper.crankClaims(b.battleId));
      // Elo nur bei echter Auflösung (Voids nicht) und nur, wenn die DB die aktuellen Ratings geliefert hat
      const rival = rivalIdOf(b)!;
      const ratings = await db.ratings([b.hostUserId, rival]);
      if (ratings) {
        const up = updateElo({ ratingA: ratings[0]!, ratingB: ratings[1]!, winner: s.winner, scoreA: sc.a, scoreB: sc.b });
        void db.updateRatings({ userId: b.hostUserId, rating: up.ratingA, won: s.winner === "A" }, { userId: rival, rating: up.ratingB, won: s.winner === "B" });
        void db.event("market_resolved", b.battleId, { winner: s.winner, scoreA: sc.a, scoreB: sc.b, deltaA: up.deltaA });
      } else {
        void db.event("market_resolved", b.battleId, { winner: s.winner, scoreA: sc.a, scoreB: sc.b, eloSkipped: true });
      }
      metrics.inc("markets_resolved");
    } else if (s.kind === "void") {
      m.void(s.reason);
      const tx = await keep("void", keeper.voidMarket(b.battleId, s.reason));
      void db.market({ ...marketRow(r), resolvedTx: typeof tx === "string" ? tx : null });
      void keep("crank", keeper.crankClaims(b.battleId)); // Refunds auszahlen, wie bei der Auflösung
      metrics.inc("markets_void");
      void db.event("market_void", b.battleId, { reason: s.reason });
    }
    pushMarket(r);
  }

  /** Entscheidung prüfen; bei Auflösung/Void Markt abschließen und Battle-Zeile fortschreiben. */
  function trySettle(r: Rec) {
    if (r.settlement.kind !== "pending") return;
    const s = decide(r.state, Date.now());
    if (s.kind === "pending") return;
    r.settlement = s;
    if (r.mirror) void finalizeMarket(r, s);
    void db.battle(battleRow(r));
    pushBattle(r);
  }

  const remove = (r: Rec) => {
    recs.delete(r.state.battleId);
    db.forget(r.state.battleId);
    events.emit("removed", r.state.battleId);
  };

  trackerEvents.on("detected", (b) => {
    const r = recOf(b);
    void db.creator(creatorOf(b, b.hostUserId));
    const rival = rivalIdOf(b);
    if (rival) void db.creator(creatorOf(b, rival));
    void db.battle(battleRow(r));
    void db.event("battle_detected", b.battleId, { hosts: Object.keys(b.hosts), battleType: b.battleType, startMs: b.startTimeMs });
    pushBattle(r);
  });

  trackerEvents.on("tick", (tick, b) => {
    const r = recOf(b);
    if (!r.mirror && !r.opening && !r.skipMarket && r.settlement.kind === "pending") {
      const facts = openFacts(b, tick.t);
      if (shouldOpenMarket(facts)) void openMarket(r, tick);
      else if (facts.tauS < OPEN_MIN_TAU_S) r.skipMarket = true;
    }
    if (r.mirror?.open) {
      const out = r.mirror.tick(tick);
      if (out.suspend) void keep("suspend", keeper.suspend(b.battleId));
      if (out.resume) void keep("resume", keeper.resume(b.battleId));
      if (out.post) {
        void keep("tick", keeper.postTick(b.battleId, out.post));
        metrics.inc("ticks_posted");
      }
      void db.tick(tick, r.mirror.pModelBps);
      pushMarket(r, true);
    }
    trySettle(r);
    pushBattle(r, true);
  });

  trackerEvents.on("ended", (b) => {
    const r = recOf(b);
    void db.event("battle_ended", b.battleId, { reason: b.endReason, scores: b.scores });
    void db.battle(battleRow(r));
    trySettle(r);
    pushBattle(r);
  });

  trackerEvents.on("result_seen", (b) => {
    const r = recOf(b);
    void db.event("result_seen", b.battleId, { result: b.result });
    trySettle(r);
  });

  trackerEvents.on("void", (b, reason) => {
    void db.event("tracker_void", b.battleId, { reason });
  });

  trackerEvents.on("closed", (b) => {
    const r = recOf(b);
    r.closed = true;
    void db.event("battle_closed", b.battleId, { reason: b.closeReason, scores: b.scores, result: b.result });
    trySettle(r);
    // Der Tracker liefert nichts mehr: ein noch offenes Battle ohne Ergebnis ist jetzt ein Void, nicht "ended" für immer
    if (r.settlement.kind === "pending") {
      r.settlement = { kind: "void", reason: b.result ? "unreachable" : "no_result" };
      if (r.mirror) void finalizeMarket(r, r.settlement);
    }
    void db.battle(battleRow(r));
    pushBattle(r);
    remove(r); // Auflösung steht jetzt immer fest; finalizeMarket hält r selbst
  });

  // Timeouts (no_result, data_gap) brauchen keinen Tick, also periodisch prüfen
  const sweep = setInterval(() => {
    for (const r of [...recs.values()]) {
      trySettle(r);
      if (r.closed && r.settlement.kind !== "pending") remove(r);
    }
  }, SWEEP_MS);

  // Spiegel an die Chain angleichen (mirror.syncFromChain): Trades, verworfene und verlorene Ticks.
  const reconcile = setInterval(async () => {
    const open = [...recs.values()].filter((r) => r.mirror?.open);
    if (!open.length) return;
    const views = await keep("reconcile", keeper.fetchMarkets(open.map((r) => r.state.battleId)));
    for (const v of views ?? []) {
      const r = recs.get(v.battleId.toString());
      if (!r?.mirror?.open) continue;
      r.mirror.syncFromChain(v);
      pushMarket(r, true); // Abgleich ändert Buch und Preis, nicht den Verlauf
    }
  }, RECONCILE_MS);

  return {
    events,
    summaries: (): BattleSummary[] => [...recs.values()].map((r) => summaryOf(r.state, r.settlement)),
    markets: (): MarketState[] => [...recs.values()].filter((r) => r.mirror).map((r) => r.mirror!.snapshot()),
    history: (battleId: string) => {
      const r = recs.get(battleId);
      if (!r) return null;
      return { battleId, tauS: tauOfState(r.state, Date.now()), history: summaryOf(r.state, r.settlement).history, priceHistory: r.mirror?.priceHistory ?? [] };
    },
    stop: () => {
      clearInterval(sweep);
      clearInterval(reconcile);
    },
  };
}

export type MarketService = ReturnType<typeof startMarketService>;
