// SolanaKeeper: setzt Market-Entscheidungen in Transaktionen gegen das battle-Programm um.
// open/resolve/void/crank werden bestätigt (Polling). Ticks sendet der Keeper seit dem Pull-Oracle (PLAN.md §13)
// nicht mehr: der Modellpreis reist signiert mit der Trade-Transaktion des Nutzers.
// RPC-Keys: Key 1 trägt alles (Sends und Reads); antwortet er mit 429, weicht der Send auf Key 2, dann 3 aus
// (Entscheidung 08.09.2026). Jeder Key hat eine eigene Drossel und eine kurze Pause nach einem 429.
import { Connection, PublicKey } from "@solana/web3.js";
import { env, solanaDevnetRpcUrls } from "@cbm/domain/env";
import { VOID_REASON_CODE, WINNER, createBattleProgram, marketPda } from "@cbm/domain/program/client";
import { createKeeperOps, type KeeperOps } from "@cbm/domain/program/keeper-ops";
import { fetchCreatorAccounts, fetchCreatorBalances, fetchMarketsByIds, fetchMarketsByPubkeys, fetchOpenMarkets, fetchPositions, fetchVault, type PositionView } from "@cbm/domain/program/reader";
import { MARKET_STATUS } from "@cbm/domain/program/constants";
import { loadPayer } from "@cbm/domain/solana/payer";
import { navPerShareE6 } from "@cbm/domain/vault/math";
import { tauS } from "@cbm/domain/rules/market";
import { CRANK_MAX_FAILURES, acrossLanes, capReached, countRpc, isRateLimited, planCrank, planSweep, rpcMethodOf, rpcStatsText, type RpcStats } from "./rules.ts";
import { msUntilUtcHour, runCreatorSweep } from "./creator-sweep.ts";
import { reconcileOpenRows } from "./reconcile.ts";
import type { BattleSummary, VoidReason } from "@cbm/domain/types";
import { recordTradesFromChain } from "@cbm/db/ingest";
import { insertVaultSnapshot, staleOpenMarkets } from "@cbm/db/queries/engine";
import * as metrics from "../oracle/metrics.ts";
import type { ChainMarket, Keeper, SettleResult } from "./types.ts";

const SEND_CONCURRENCY = Number(process.env.KEEPER_SEND_CONCURRENCY || 2);
/** Mindestabstand zwischen zwei Sends je Key (Helius Free: 1 sendTransaction pro Sekunde). */
const SEND_MIN_GAP_MS = Number(process.env.KEEPER_SEND_GAP_MS || 500);
/** Deckel gleichzeitig offener On-Chain-Märkte (Vault-Auslastung, Tracking-Deckel). */
const MAX_OPEN_MARKETS = env.KEEPER_MAX_OPEN;
const SNAPSHOT_MS = 5 * 60_000;
/** Verfall-Job (PLAN §15.1): erster Lauf 5 min nach dem Start, danach täglich um 03:00 UTC (Ruhezeit). */
const SWEEP_CREATORS_FIRST_MS = 5 * 60_000;
const SWEEP_CREATORS_HOUR_UTC = 3;
/** resolve/void sind Geld: bei 429, Blockhash-Ablauf oder Timeout mehrfach versuchen (Lehre 04.09.2026: 26 von 157
 *  Resolves scheiterten einmalig, die Märkte blieben offen und banden je 400 tUSDC). */
const SETTLE_ATTEMPTS = 3;
const SETTLE_RETRY_MS = 5_000;
/** Was trotzdem offen bleibt (Absturz, endgültig gescheiterter Void), räumt der periodische Sweep weg; Regeln in rules.ts. */
const STALE_SWEEP_MS = 2 * 60_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const firstLine = (e: any): string => String(e?.message || e).split("\n")[0] ?? "";

/** Nach einem 429 pausiert der Key kurz, statt weiter in die Drossel zu senden (jeder weitere Send wäre auch 429). */
const RATE_LIMIT_PAUSE_MS = 2_000;

class Semaphore {
  private active = 0;
  private lastStart = 0;
  private pausedUntil = 0;
  private readonly waiters: (() => void)[] = [];
  constructor(private readonly max: number, private readonly minGapMs: number) {}
  pause(ms: number) {
    this.pausedUntil = Math.max(this.pausedUntil, Date.now() + ms);
  }
  async run<T>(job: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) await new Promise<void>((r) => this.waiters.push(r));
    this.active++;
    try {
      const wait = Math.max(this.lastStart + this.minGapMs, this.pausedUntil) - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      this.lastStart = Date.now();
      return await job();
    } finally {
      this.active--;
      this.waiters.shift()?.();
    }
  }
}

/** Connection mit Zähler je Key und JSON-RPC-Methode (eigenes fetch der web3.js-Connection). Ohne die interne
 *  429-Wiederholung von web3.js (bis zu 5 × auf demselben Key, 0,5 bis 8 s): ein 429 ist genau ein Aufruf, dann weicht
 *  der Keeper auf den nächsten Key aus (Befund 08.09.2026: 5.375 Aufrufe für 1.650 echte Sends). */
const countingConnection = (url: string, key: string, stats: RpcStats): Connection =>
  new Connection(url, {
    commitment: "confirmed",
    disableRetryOnRateLimit: true,
    fetch: (async (info: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      const method = rpcMethodOf(init?.body);
      try {
        const res = await fetch(info, init);
        countRpc(stats, key, method, res.status === 429 ? "429" : res.ok ? "ok" : "error");
        return res;
      } catch (e) {
        countRpc(stats, key, method, "error");
        throw e;
      }
    }) as any, // web3.js typisiert fetch über node-fetch, zur Laufzeit ist es globalThis.fetch
  });

interface Lane {
  key: string;
  connection: Connection;
  ops: KeeperOps;
  sem: Semaphore;
}

export class SolanaKeeper implements Keeper {
  private readonly rpcStats: RpcStats = {};
  private readonly payer = loadPayer();
  /** Key 1 zuerst; bei 429 der nächste. Reads laufen immer über Key 1. */
  private readonly lanes: Lane[] = solanaDevnetRpcUrls().map((url, i) => {
    const connection = countingConnection(url, `key${i + 1}`, this.rpcStats);
    const program = createBattleProgram(connection, this.payer);
    return { key: `key${i + 1}`, connection, ops: createKeeperOps(connection, program, this.payer, new PublicKey(env.TEST_USDC_MINT!)), sem: new Semaphore(SEND_CONCURRENCY, SEND_MIN_GAP_MS) };
  });
  private readonly connection = this.lanes[0]!.connection;
  private readonly program = createBattleProgram(this.connection, this.payer);
  private readonly openMarkets = new Set<string>();
  /** offene Märkte anderer Prozesse laut letztem Sweep (Redeploy-Überlappung): zählen mit gegen den Deckel */
  private foreignOpen = 0;
  /** laufende resolve/void, für drain() beim Herunterfahren */
  private readonly inFlight = new Set<Promise<unknown>>();
  private readonly crankFailures = new Map<string, number>();
  private cranking = false;
  private readonly snapshotTimer: NodeJS.Timeout;
  private staleTimer: NodeJS.Timeout | null = null;
  private creatorSweepTimer: NodeJS.Timeout | null = null;
  private sweepingCreators = false;
  private sweeping = false;
  /** openMarket wartet, bis das Aufräumen verwaister Märkte durch ist (sonst füllt sich der Vault-Deckel). */
  private readonly ready: Promise<void>;

  constructor() {
    if (!env.TEST_USDC_MINT) throw new Error("TEST_USDC_MINT fehlt");
    console.log(`[keeper] solana · ${this.payer.publicKey.toBase58()} · ${this.lanes.length} RPC-Keys (Key 1, bei 429 weiter) · concurrency ${SEND_CONCURRENCY}/Key · gap ${SEND_MIN_GAP_MS} ms · max open ${MAX_OPEN_MARKETS}`);
    this.snapshotTimer = setInterval(() => void this.snapshotVault(), SNAPSHOT_MS);
    this.creatorSweepTimer = setTimeout(() => {
      void this.sweepExpiredCreators();
      const daily = () => {
        this.creatorSweepTimer = setTimeout(() => {
          void this.sweepExpiredCreators();
          daily();
        }, msUntilUtcHour(Date.now(), SWEEP_CREATORS_HOUR_UTC));
      };
      daily();
    }, SWEEP_CREATORS_FIRST_MS);
    this.ready = this.voidStaleMarkets().then(() => {
      this.staleTimer = setInterval(() => void this.voidStaleMarkets().then(() => this.crankUnclaimed()).then(() => this.reconcileOpenRows()), STALE_SWEEP_MS);
      return this.snapshotVault();
    });
  }

  /**
   * Märkte, die on-chain offen sind, aber keinem laufenden Battle mehr gehören (Neustart, Absturz,
   * endgültig gescheiterte Auflösung), würden e_max im Vault für immer binden. Void mit Refund, danach
   * Claims cranken. Läuft beim Start und danach alle STALE_SWEEP_MS.
   */
  private async voidStaleMarkets() {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      const now = Date.now();
      const { stale, foreignOpen } = planSweep(await fetchOpenMarkets(this.connection, this.program), this.openMarkets, now);
      this.foreignOpen = foreignOpen; // laufende Märkte eines anderen Prozesses belegen den Deckel mit
      if (!stale.length) return;
      console.log(`[keeper] ${stale.length} verwaiste offene Märkte on-chain → void`);
      // parallel durch die Drossel statt seriell: nach einem Absturz mit 20 Märkten blockierte der Sweep sonst minutenlang openMarket
      await Promise.allSettled(
        stale.map(async (m) => {
          try {
            const sig = await this.send((ops) => ops.voidMarket(m.battleId, VOID_REASON_CODE.unreachable));
            // Status in die DB-Zeile über dasselbe Event-Ingest wie Claims: der Service kennt diesen Markt nicht mehr
            await recordTradesFromChain(this.connection, sig).catch((e) => console.warn(`[keeper] stale void ${m.battleId} nicht gespiegelt: ${firstLine(e)}`));
            await this.recordClaims(await this.send((ops) => ops.crankClaims(m.battleId)));
            await this.creditCreators(m.battleId.toString()).catch((e) => console.warn(`[keeper] stale credit ${m.battleId}: ${firstLine(e)}`)); // Creator-Anteile auch beim Sweep-Void (PLAN §14)
            metrics.inc("keeper_void_stale");
          } catch (e: any) {
            console.warn(`[keeper] stale void ${m.battleId}: ${firstLine(e)}`);
          }
        }),
      );
    } catch (e: any) {
      console.warn(`[keeper] stale scan: ${firstLine(e)}`);
    } finally {
      this.sweeping = false;
    }
  }

  /** Abgleich verwaister DB-Zeilen gegen die Chain (keeper/reconcile.ts); Signaturen älteste zuerst, damit resolve vor claim landet. */
  private async reconcileOpenRows() {
    try {
      const r = await reconcileOpenRows({
        staleOpenRows: staleOpenMarkets,
        signaturesOf: async (pubkey) => (await this.connection.getSignaturesForAddress(new PublicKey(pubkey), { limit: 20 }, "confirmed")).reverse().map((s) => s.signature),
        ingest: (sig) => recordTradesFromChain(this.connection, sig),
        nowMs: Date.now,
      });
      if (r.rows) console.log(`[keeper] reconcile: ${r.rows} Zeilen zu lange open, ${r.replayed} Transaktionen eingespielt, ${r.failed.length} gescheitert`);
      for (const f of r.failed) console.warn(`[keeper] reconcile ${f.battleId}: ${f.error}`);
      if (r.failed.length) metrics.inc("keeper_errors", r.failed.length);
    } catch (e) {
      console.warn(`[keeper] reconcile: ${firstLine(e)}`);
    }
  }

  /**
   * Nachlauf für Auszahlungen: der Crank direkt nach resolve/void läuft nur einmal; scheitert er (429, Blockhash),
   * blieben Positionen bis zum manuellen Claim liegen (Befund 05.09.2026). Alle STALE_SWEEP_MS: alle Positionen
   * lesen, deren Märkte abgeschlossen sind und deren Battle seit ≥ 1 min vorbei ist, erneut cranken.
   */
  private async crankUnclaimed() {
    if (this.cranking) return; // kein zweiter Durchlauf parallel (doppelte Claims)
    this.cranking = true;
    try {
      const positions = await fetchPositions(this.connection, this.program, {});
      if (!positions.length) return;
      const byMarket = new Map<string, PositionView[]>();
      for (const p of positions) byMarket.set(p.market, [...(byMarket.get(p.market) ?? []), p]);
      const keys = [...byMarket.keys()].map((k) => new PublicKey(k));
      const markets = [];
      for (let i = 0; i < keys.length; i += 100) markets.push(...(await fetchMarketsByPubkeys(this.connection, this.program, keys.slice(i, i + 100)))); // RPC-Limit 100 je Aufruf
      // Fällig heißt: der letzte Crank hat die Positionen nicht geschlossen. Nach CRANK_MAX_FAILURES Versuchen wird der Markt
      // aufgegeben (z. B. Wallet ohne tUSDC-Konto), sonst liefe das alle 2 min für immer; die Position bleibt selbst abholbar.
      const due = planCrank(markets, this.crankFailures, Date.now());
      if (!due.length) return;
      console.log(`[keeper] ${due.length} abgeschlossene Märkte mit offenen Positionen → crank`);
      for (const m of due) {
        const id = m.battleId.toString();
        if (this.crankFailures.get(id) === CRANK_MAX_FAILURES) console.warn(`[keeper] crank ${id}: letzter Versuch, danach aufgegeben`);
        try {
          await this.recordClaims(await this.send((ops) => ops.crankClaims(m.battleId, byMarket.get(m.pubkey))));
          metrics.inc("keeper_crank_sweep");
        } catch (e: any) {
          console.warn(`[keeper] crank sweep ${id}: ${firstLine(e)}`);
        }
      }
    } catch (e: any) {
      console.warn(`[keeper] crank scan: ${firstLine(e)}`);
    } finally {
      this.cranking = false;
    }
  }

  stop() {
    clearInterval(this.snapshotTimer);
    if (this.staleTimer) clearInterval(this.staleTimer);
    if (this.creatorSweepTimer) clearTimeout(this.creatorSweepTimer);
  }

  /** Verfall-Job (PLAN §15.1): alle Creator-Konten lesen, fällige per sweep_creator an die Treasury. Regel in rules.ts. */
  async sweepExpiredCreators(): Promise<{ checked: number; swept: number; failed: number }> {
    if (this.sweepingCreators) return { checked: 0, swept: 0, failed: 0 };
    this.sweepingCreators = true;
    try {
      const r = await runCreatorSweep({
        fetchAccounts: () => fetchCreatorAccounts(this.connection, this.program),
        fetchBalances: (ids) => fetchCreatorBalances(this.connection, ids),
        sweep: (ids) => this.send((ops) => ops.sweepCreators(ids)),
        nowS: () => Math.floor(Date.now() / 1000),
      });
      metrics.inc("creators_swept", r.swept.length);
      if (r.failed.length) metrics.inc("keeper_errors", r.failed.length);
      console.log(`[keeper] creator sweep: ${r.checked} Konten geprüft, ${r.due.length} fällig, ${r.swept.length} verfallen an die Treasury, ${r.failed.length} gescheitert`);
      for (const f of r.failed) console.warn(`[keeper] sweep ${f.tiktokUserId}: ${f.error}`);
      for (const sig of r.signatures) await recordTradesFromChain(this.connection, sig).catch((e) => console.warn(`[keeper] sweep events nicht gespeichert ${sig.slice(0, 12)}…: ${firstLine(e)}`));
      return { checked: r.checked, swept: r.swept.length, failed: r.failed.length };
    } catch (e) {
      metrics.inc("keeper_errors");
      console.error(`[keeper] creator sweep: ${firstLine(e)}`);
      return { checked: 0, swept: 0, failed: 1 };
    } finally {
      this.sweepingCreators = false;
    }
  }

  /** Ein Send: Key 1, bei 429 der nächste Key (Pause für den gedrosselten); andere Fehler gehen sofort nach oben. */
  private send<T>(job: (ops: KeeperOps) => Promise<T>): Promise<T> {
    return acrossLanes(
      this.lanes,
      (lane) =>
        lane.sem.run(async () => {
          try {
            return await job(lane.ops);
          } catch (e) {
            // Pause setzen, BEVOR die Drossel den nächsten wartenden Send freigibt (sonst startet er in den 429 hinein)
            if (isRateLimited(e)) lane.sem.pause(RATE_LIMIT_PAUSE_MS);
            throw e;
          }
        }),
      isRateLimited,
      (lane) => {
        metrics.inc("rpc_429");
        console.warn(`[keeper] ${lane.key} 429, weiche auf den nächsten Key aus`);
      },
    );
  }

  /** Bis zu SETTLE_ATTEMPTS Versuche über alle Keys. „MarketFinalized“ heißt: ein früherer Versuch ist doch gelandet. */
  /** null: der Markt war schon abgeschlossen (ein früherer Versuch ist gelandet); der Aufrufer liest dann den Chain-Stand. */
  private async withRetry(what: string, battleId: string, job: () => Promise<string>): Promise<string | null> {
    let last: unknown;
    for (let i = 1; i <= SETTLE_ATTEMPTS; i++) {
      try {
        return await job();
      } catch (e: any) {
        if (firstLine(e).includes("MarketFinalized")) {
          console.warn(`[keeper] ${what} ${battleId}: bereits finalisiert (früherer Versuch gelandet)`);
          return null;
        }
        last = e;
        console.warn(`[keeper] ${what} ${battleId} Versuch ${i}/${SETTLE_ATTEMPTS}: ${firstLine(e)}`);
        if (i < SETTLE_ATTEMPTS) await sleep(SETTLE_RETRY_MS);
      }
    }
    throw last;
  }

  private async snapshotVault() {
    try {
      const v = await fetchVault(this.program);
      if (!v) return;
      const navPerShare = navPerShareE6(v);
      await insertVaultSnapshot({ t: Date.now(), ownedLiquidity: v.ownedLiquidity, totalShares: v.totalShares, navPerShare, feePool: v.feePool, totalLocked: v.totalLocked });
    } catch (e: any) {
      console.warn(`[keeper] vault snapshot: ${e?.message || e}`);
    }
  }

  fetchMarkets(battleIds: string[]): Promise<ChainMarket[]> {
    return fetchMarketsByIds(this.connection, this.program, battleIds.map(BigInt));
  }

  async openMarket(battle: BattleSummary, p0Bps: number, l0: bigint): Promise<string> {
    await this.ready;
    if (capReached(this.openMarkets.size, this.foreignOpen, MAX_OPEN_MARKETS)) {
      metrics.inc("keeper_open_capped");
      throw new Error(`Deckel erreicht: ${this.openMarkets.size} eigene + ${this.foreignOpen} fremde offene On-Chain-Märkte (max ${MAX_OPEN_MARKETS})`);
    }
    this.openMarkets.add(battle.battleId);
    const battleId = BigInt(battle.battleId);
    const now = Date.now();
    const startMs = battle.startMs ?? now;
    const sig = await this.send((ops) =>
      ops.openMarket({
        battleId,
        creatorA: BigInt(battle.creatorA.userId),
        creatorB: BigInt(battle.creatorB.userId),
        p0Bps,
        l0,
        durationS: battle.durationS,
        startMs,
        tauS: tauS(startMs, battle.durationS, now),
      }),
    ).catch((err) => {
      this.openMarkets.delete(battle.battleId);
      throw err;
    });
    metrics.inc("keeper_open");
    console.log(`[keeper] open ${battle.battleId} @${battle.creatorA.displayId} vs @${battle.creatorB.displayId} p0 ${p0Bps} ${sig.slice(0, 12)}…`);
    return marketPda(battleId).toBase58();
  }

  /** Der Markt bleibt bis zum Abschluss in openMarkets, damit der Sweep ihn nicht parallel voidet. */
  resolve(battleId: string, winner: "A" | "B", scoreA: number, scoreB: number, endMs: number): Promise<SettleResult> {
    return this.track(this.resolveInner(battleId, winner, scoreA, scoreB, endMs));
  }

  /** Laufende Settlements merken, damit drain() sie beim Herunterfahren abwarten kann. */
  private track<T>(p: Promise<T>): Promise<T> {
    this.inFlight.add(p);
    return p.finally(() => this.inFlight.delete(p));
  }

  async drain(timeoutMs: number): Promise<void> {
    if (!this.inFlight.size) return;
    console.log(`[keeper] warte auf ${this.inFlight.size} laufende Auflösungen (max ${timeoutMs / 1000} s)`);
    await Promise.race([Promise.allSettled([...this.inFlight]), sleep(timeoutMs)]);
  }

  stats(): string {
    return rpcStatsText(this.rpcStats);
  }

  /** Chain-Stand nach „bereits finalisiert“: was ein früherer Versuch tatsächlich hinterlassen hat. */
  private async settledOnChain(battleId: string): Promise<SettleResult> {
    const [m] = await fetchMarketsByIds(this.connection, this.program, [BigInt(battleId)]);
    return { kind: m?.status === MARKET_STATUS.RESOLVED ? "resolved" : "voided", signature: null };
  }

  private async resolveInner(battleId: string, winner: "A" | "B", scoreA: number, scoreB: number, endMs: number): Promise<SettleResult> {
    try {
      const signature = await this.withRetry("resolve", battleId, () =>
        this.send((ops) => ops.resolve(BigInt(battleId), winner === "A" ? WINNER.A : WINNER.B, BigInt(scoreA), BigInt(scoreB), endMs)),
      );
      if (signature === null) return await this.settledOnChain(battleId);
      metrics.inc("keeper_resolve");
      console.log(`[keeper] resolve ${battleId} ${winner} ${scoreA}:${scoreB} ${signature.slice(0, 12)}…`);
      return { kind: "resolved", signature };
    } catch (e: any) {
      // Ergebnis bekannt, aber nicht auf die Chain zu bringen: Refund ist besser als ein ewig offener Markt.
      // Der Aufrufer bekommt das ausdrücklich als `voided` (Review 05.09.2026: vorher galt der Void als Resolve).
      console.error(`[keeper] resolve ${battleId} endgültig gescheitert → void: ${firstLine(e)}`);
      const sig = await this.voidMarket(battleId, "unreachable");
      return sig === null ? await this.settledOnChain(battleId) : { kind: "voided", signature: sig };
    } finally {
      this.openMarkets.delete(battleId);
    }
  }

  /** null: der Markt war schon abgeschlossen (siehe withRetry). */
  voidMarket(battleId: string, reason: VoidReason): Promise<string | null> {
    return this.track(this.voidInner(battleId, reason));
  }

  private async voidInner(battleId: string, reason: VoidReason): Promise<string | null> {
    try {
      const sig = await this.withRetry("void", battleId, () => this.send((ops) => ops.voidMarket(BigInt(battleId), VOID_REASON_CODE[reason] ?? 0)));
      if (sig !== null) {
        metrics.inc("keeper_void");
        console.log(`[keeper] void ${battleId} ${reason} ${sig.slice(0, 12)}…`);
      }
      return sig;
    } finally {
      this.openMarkets.delete(battleId);
    }
  }

  async crankClaims(battleId: string): Promise<void> {
    const sigs = await this.send((ops) => ops.crankClaims(BigInt(battleId)));
    metrics.inc("keeper_crank", sigs.length);
    if (sigs.length) console.log(`[keeper] crank ${battleId} ${sigs.length} tx`);
    await this.recordClaims(sigs);
  }

  /** Creator-Anteile nach dem Settlement (PLAN §14): Markt lesen, ohne Anteile nichts senden, sonst credit_creators; „bereits gutgeschrieben“ zählt als erledigt. */
  async creditCreators(battleId: string): Promise<"credited" | "already" | "skipped"> {
    const [m] = await fetchMarketsByIds(this.connection, this.program, [BigInt(battleId)]);
    if (!m) throw new Error(`Markt ${battleId} nicht auf der Chain`);
    if (m.creatorsCredited) return "already";
    if (m.creatorFeesA + m.creatorFeesB === 0n) return "skipped";
    try {
      const sig = await this.send((ops) => ops.creditCreators(BigInt(battleId), m.creatorA, m.creatorB));
      metrics.inc("keeper_credit_creators");
      console.log(`[keeper] credit_creators ${battleId} A ${m.creatorFeesA} B ${m.creatorFeesB} ${sig.slice(0, 12)}…`);
      await recordTradesFromChain(this.connection, sig).catch((e) => console.warn(`[keeper] creator events nicht gespeichert ${sig.slice(0, 12)}…: ${firstLine(e)}`));
      return "credited";
    } catch (e) {
      if (firstLine(e).includes("CreatorsAlreadyCredited")) return "already";
      throw e;
    }
  }

  /** Markt-Konten schließen (PLAN §14.7): erst prüfen, was noch existiert, dann gebündelt senden; Ergebnis je Markt. */
  async closeMarkets(battleIds: string[]): Promise<Map<string, "closed" | "gone" | "not_closable" | "error">> {
    const out = new Map<string, "closed" | "gone" | "not_closable" | "error">();
    if (!battleIds.length) return out;
    const existing = await fetchMarketsByIds(this.connection, this.program, battleIds.map(BigInt));
    const known = new Set(existing.map((m) => m.battleId.toString()));
    for (const id of battleIds) if (!known.has(id)) out.set(id, "gone");
    const todo = existing.filter((m) => m.status === MARKET_STATUS.RESOLVED || m.status === MARKET_STATUS.VOID).map((m) => m.battleId);
    for (const m of existing) if (!(m.status === MARKET_STATUS.RESOLVED || m.status === MARKET_STATUS.VOID)) out.set(m.battleId.toString(), "not_closable");
    if (!todo.length) return out;
    const r = await this.send((ops) => ops.closeMarkets(todo));
    for (const id of r.closed) out.set(id.toString(), "closed");
    for (const f of r.failed) out.set(f.battleId.toString(), f.error.includes("MarketNotClosable") ? "not_closable" : "error");
    metrics.inc("keeper_close", r.closed.length);
    if (r.closed.length) console.log(`[keeper] close_market ${r.closed.length} Konten, ${r.failed.length} nicht schließbar`);
    for (const sig of r.signatures) await recordTradesFromChain(this.connection, sig).catch((e) => console.warn(`[keeper] close events nicht gespeichert ${sig.slice(0, 12)}…: ${firstLine(e)}`));
    return out;
  }

  /** Wer sendet, schreibt: Claim-Events der Crank-Transaktionen ins Read-Model (Portfolio, Leaderboard). */
  private async recordClaims(sigs: string[]) {
    for (const sig of sigs) {
      await recordTradesFromChain(this.connection, sig).catch((e) => console.warn(`[keeper] claims nicht gespeichert ${sig.slice(0, 12)}…: ${firstLine(e)}`));
    }
  }
}
