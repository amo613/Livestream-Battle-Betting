// Market-Lebenszyklus: hört auf den Tracker, entscheidet mit den Domänenregeln (open/suspend/resolve/void),
// ruft den Keeper, spiegelt den Markt (MarketMirror), schreibt ins Read-Model und pusht Battle-/Market-Records.
import { condense } from "@cbm/domain/rules/series";
import { EventEmitter } from "node:events";
import { OPEN_MIN_TAU_S, shouldOpenMarket, type Settlement } from "@cbm/domain/rules/market";
import { priorFromRatings, updateElo } from "@cbm/domain/rating/elo";
import { toBps } from "@cbm/domain/pricing/model";
import type { SignedTick, SignedTickFields } from "@cbm/domain/program/signed-tick";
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
  /** letztes Tracker-Ereignis; Sicherheitsnetz: entschieden und 2 min still ⇒ raus aus dem Snapshot */
  lastActivityAt: number;
}

/** Entschiedene Battles, für die kein `closed` mehr kommt, fliegen nach dieser Stille trotzdem raus. */
const SETTLED_LINGER_MS = 120_000;

export interface MarketServiceDeps {
  keeper: Keeper;
  db: DbPort;
  l0: bigint;
  /** Signiert den aktuellen Tick mit dem Keeper-Key (PLAN.md §13); die Web-App legt ihn in die Trade-Transaktion. */
  signTick: (t: SignedTickFields) => SignedTick;
}

export type SignedTickReply = { ok: true; signed: SignedTick } | { ok: false; reason: "unknown_market" | "not_tradable" };

const SWEEP_MS = 5_000;
/** Nachlauf für credit_creators (PLAN §14): DB-Warteschlange alle 2 min, höchstens so viele Versuche je Markt. */
const CREDIT_SWEEP_MS = 120_000;
const CREDIT_MAX_ATTEMPTS = 3;
/** Markt-Konten schließen (PLAN §14.7): nach dem Settlement direkt, Nachlauf über die DB, höchstens so viele Versuche. */
const CLOSE_MAX_ATTEMPTS = 3;
/** Spiegel-Abgleich mit der Chain: ein RPC-Aufruf für alle offenen Märkte. */
const RECONCILE_MS = 10_000;

export function startMarketService({ keeper, db, l0, signTick }: MarketServiceDeps) {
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
      durationS: b.durationS != null ? b.durationS + (b.extraDurationS ?? 0) : null, // wie Snapshot und Chain: inklusive Verlängerung
      status: statusOf(b, r.settlement),
      winner: r.settlement.kind === "win" ? r.settlement.winner : null,
      voidReason: r.settlement.kind === "void" ? r.settlement.reason : null,
      finalScoreA: s.a,
      finalScoreB: s.b,
      detectedMs: b.detectedAt,
      regions: b.regions,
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
      // Kurve nur beim Abschluss festhalten (Gewinn-Karte); offene Märkte tragen sie im Spiegel
      series: m.status === "resolved" || m.status === "void" ? condense(m.priceHistory).map((p) => ({ t: p.t, p: p.pA })) : null,
    };
  };

  const recOf = (b: BattleState): Rec => {
    let r = recs.get(b.battleId);
    if (!r) {
      r = { state: b, mirror: null, settlement: { kind: "pending" }, opening: false, skipMarket: false, lastActivityAt: Date.now() };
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
      r.mirror = new MarketMirror(b.battleId, pubkey, l0, p0, summary.durationS, tick.tauS, tick.t);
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

  /** Nach jedem Settlement auf der Chain: Claims cranken, dann Creator-Anteile gutschreiben und in der DB abhaken (PLAN §14). */
  async function afterSettlement(battleId: string) {
    await keep("crank", keeper.crankClaims(battleId));
    await creditCreators(battleId);
    await closeMarkets([battleId]);
  }

  /** Konten schließen: `closed` und `gone` ⇒ abhaken; `not_closable` (Restposition, Gutschrift fehlt) ⇒ Versuch zählen, der Nachlauf kommt wieder. */
  async function closeMarkets(battleIds: string[], countAttempt = true) {
    if (!battleIds.length) return;
    try {
      const r = await keeper.closeMarkets(battleIds);
      for (const [id, outcome] of r) {
        if (outcome === "closed" || outcome === "gone") {
          await db.markMarketClosed(id);
          if (outcome === "closed") metrics.inc("markets_closed");
        } else if (countAttempt) await db.bumpCloseAttempts(id);
      }
    } catch (e: any) {
      metrics.inc("keeper_errors");
      console.error(`keeper close_market: ${e?.message || e}`);
      if (countAttempt) for (const id of battleIds) await db.bumpCloseAttempts(id);
    }
  }

  /** Eine Gutschrift versuchen: erledigt (auch „schon gutgeschrieben“/„nichts zu tun“) ⇒ abhaken, sonst Versuch zählen
   *  (`countAttempt` false, wenn der Nachlauf den Versuch schon beim Beanspruchen gezählt hat). */
  async function creditCreators(battleId: string, countAttempt = true) {
    try {
      const outcome = await keeper.creditCreators(battleId);
      metrics.inc(outcome === "credited" ? "creators_credited" : "creators_credit_noop");
      await db.markCreatorsCredited(battleId);
      if (outcome === "credited") void db.event("creators_credited", battleId, {});
    } catch (e: any) {
      metrics.inc("keeper_errors");
      console.error(`keeper credit_creators ${battleId}: ${e?.message || e}`);
      if (countAttempt) await db.bumpCreditAttempts(battleId);
    }
  }

  async function finalizeMarket(r: Rec, s: Settlement) {
    const m = r.mirror!;
    const b = r.state;
    const sc = scoresOf(b);
    if (s.kind === "win") {
      // Spiegel zuerst schließen: ab jetzt keine Ticks/Halts mehr für diesen Markt, während der Resolve auf der Chain läuft
      m.resolve(s.winner);
      pushMarket(r);
      let res: Awaited<ReturnType<typeof keeper.resolve>> | null = null;
      try {
        res = await keeper.resolve(b.battleId, s.winner, sc.a, sc.b, b.endTimeMs ?? b.endedAt ?? Date.now());
      } catch (e: any) {
        metrics.inc("keeper_errors");
        console.error(`keeper resolve: ${e?.message || e}`);
      }
      if (res?.kind !== "resolved") {
        // Chain sagt Void (Resolve nicht durchzubringen) oder gar nichts (auch der Void scheiterte): dann ist der Markt
        // NICHT aufgelöst. Kein Elo, keine Gewinner-Zeile; der Sweep voidet on-chain nach, falls nötig.
        r.settlement = { kind: "void", reason: "unreachable" };
        m.void("unreachable");
        void db.market({ ...marketRow(r), resolvedTx: res?.signature ?? null });
        void db.battle(battleRow(r));
        if (res) void afterSettlement(b.battleId); // nur wenn der Void auf der Chain steht
        metrics.inc("markets_void");
        void db.event("market_void", b.battleId, { reason: "unreachable", intendedWinner: s.winner, onChain: res ? "voided" : "open" });
        pushBattle(r);
        pushMarket(r);
        return;
      }
      void db.market({ ...marketRow(r), resolvedTx: res.signature });
      void afterSettlement(b.battleId);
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
      void afterSettlement(b.battleId); // Refunds auszahlen und Creator-Anteile gutschreiben, wie bei der Auflösung
      metrics.inc("markets_void");
      void db.event("market_void", b.battleId, { reason: s.reason });
    }
    pushMarket(r);
  }

  /** Entscheidung prüfen; bei Auflösung/Void Markt abschließen und Battle-Zeile fortschreiben. */
  async function trySettle(r: Rec): Promise<void> {
    if (r.settlement.kind !== "pending") return;
    const s = decide(r.state, Date.now());
    if (s.kind === "pending") return;
    r.settlement = s;
    void db.battle(battleRow(r));
    pushBattle(r);
    if (r.mirror) await finalizeMarket(r, s);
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
    r.lastActivityAt = tick.t;
    if (r.settlement.kind !== "pending") return; // entschieden: keine Ticks, keine Pushes mehr
    if (!r.mirror && !r.opening && !r.skipMarket && r.settlement.kind === "pending") {
      const facts = openFacts(b, tick.t);
      if (shouldOpenMarket(facts)) void openMarket(r, tick);
      else if (facts.tauS < OPEN_MIN_TAU_S) r.skipMarket = true;
    }
    if (r.mirror?.open) {
      // Kein Send: der Tick wird zum signierbaren Stand des Spiegels, die Chain bekommt ihn mit dem nächsten Trade.
      r.mirror.tick(tick);
      metrics.inc("ticks_applied");
      void db.tick(tick, r.mirror.pModelBps);
      pushMarket(r, true);
    }
    void trySettle(r);
    pushBattle(r, true);
  });

  trackerEvents.on("ended", (b) => {
    const r = recOf(b);
    r.lastActivityAt = Date.now();
    void db.event("battle_ended", b.battleId, { reason: b.endReason, scores: b.scores });
    void db.battle(battleRow(r));
    void trySettle(r);
    pushBattle(r);
  });

  trackerEvents.on("result_seen", (b) => {
    const r = recOf(b);
    void db.event("result_seen", b.battleId, { result: b.result });
    void trySettle(r);
  });

  trackerEvents.on("void", (b, reason) => {
    void db.event("tracker_void", b.battleId, { reason });
  });

  // Der Tracker hat das Battle geschlossen: settle() entscheidet dank closeReason immer (Ergebnis ⇒ win, sonst Void).
  // Entfernt wird erst NACH dem Chain-Abschluss, sonst kommt ein `market`/`battle`-Push nach dem `removed` an
  // und der Browser legt das Battle wieder an (Befund 06.09.2026).
  trackerEvents.on("closed", (b) => {
    const r = recOf(b);
    r.lastActivityAt = Date.now();
    void db.event("battle_closed", b.battleId, { reason: b.closeReason, scores: b.scores, result: b.result });
    void (async () => {
      await trySettle(r);
      void db.battle(battleRow(r));
      pushBattle(r);
      remove(r);
    })();
  });

  // Timeouts (no_result, data_gap) brauchen keinen Tick, also periodisch prüfen
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const r of [...recs.values()]) {
      if (r.settlement.kind === "pending") {
        void trySettle(r);
      } else if (!r.mirror?.open && now - r.lastActivityAt > SETTLED_LINGER_MS) {
        // Sicherheitsnetz: entschieden, Markt zu, seit 2 min kein Tracker-Ereignis und kein `closed` ⇒ raus
        remove(r);
      }
    }
  }, SWEEP_MS);

  // Nachlauf: Märkte, deren Gutschrift liegen blieb (Crash, 429 auf allen Keys), aus der DB nachholen
  let crediting = false;
  const creditSweep = setInterval(async () => {
    if (crediting) return;
    crediting = true;
    try {
      // Beanspruchen zählt den Versuch; nur Märkte, die seit mindestens einer Minute abgeschlossen sind (der direkte Weg läuft noch)
      const due = (await db.claimMarketsAwaitingCreatorCredit(CREDIT_MAX_ATTEMPTS, Date.now() - 60_000)) ?? [];
      for (const m of due) if (!recs.get(m.battleId)?.mirror?.open) await creditCreators(m.battleId, false);
      // danach Konten schließen, deren Gutschrift steht und deren Claims durch sind (Versuch beim Beanspruchen gezählt)
      const closable = (await db.claimMarketsAwaitingClose(CLOSE_MAX_ATTEMPTS, Date.now() - 60_000)) ?? [];
      await closeMarkets(closable.map((m) => m.battleId).filter((id) => !recs.get(id)?.mirror?.open), false);
    } finally {
      crediting = false;
    }
  }, CREDIT_SWEEP_MS);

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
    /** Signierter aktueller Tick für einen Trade; nur solange der Markt hier offen, unpausiert und unentschieden ist. */
    signedTick: (battleId: string): SignedTickReply => {
      const r = recs.get(battleId);
      if (!r?.mirror) return { ok: false, reason: "unknown_market" };
      const cur = r.settlement.kind === "pending" ? r.mirror.signable(Date.now()) : null;
      if (!cur) return { ok: false, reason: "not_tradable" };
      const { battleId: bid, tickId, tauS, scoreA, scoreB, pModelBps } = cur;
      return { ok: true, signed: signTick({ battleId: bid, tickId, tauS, scoreA, scoreB, pModelBps, issuedTs: Math.floor(Date.now() / 1000) }) };
    },
    /** Battle und Markt für den Erstzustand der Battle-Seite (Web rendert damit serverseitig, PLAN §15.6). */
    battle: (battleId: string): { battle: BattleSummary; market: MarketState | null } | null => {
      const r = recs.get(battleId);
      return r ? { battle: summaryOf(r.state, r.settlement), market: r.mirror?.snapshot() ?? null } : null;
    },
    history: (battleId: string) => {
      const r = recs.get(battleId);
      if (!r) return null;
      return { battleId, tauS: tauOfState(r.state, Date.now()), history: summaryOf(r.state, r.settlement).history, priceHistory: r.mirror?.priceHistory ?? [] };
    },
    stop: () => {
      clearInterval(sweep);
      clearInterval(reconcile);
      clearInterval(creditSweep);
    },
  };
}

export type MarketService = ReturnType<typeof startMarketService>;
