// SolanaKeeper: setzt Market-Entscheidungen in Transaktionen gegen das battle-Programm um.
// open/resolve/void werden bestätigt (Polling). Ticks werden nur gesendet: je Markt seriell, global
// höchstens SEND_CONCURRENCY parallel, und pro Markt gewinnt immer der neueste Tick (ältere werden
// verworfen). Ein veralteter Tick (TickNotNewer) ist harmlos: der nächste trägt den aktuellen Stand.
// Lehre 04.09.2026: ohne Drossel antwortet Helius-Devnet bei ~50 Märkten mit 429.
import { ComputeBudgetProgram, Connection, PublicKey, Transaction } from "@solana/web3.js";
import { env, solanaDevnetRpcUrl, solanaDevnetRpcUrls } from "@cbm/domain/env";
import { VOID_REASON_CODE, WINNER, createBattleProgram, marketPda, postTickIx, setHaltIx } from "@cbm/domain/program/client";
import { createKeeperOps } from "@cbm/domain/program/keeper-ops";
import { fetchMarketsByIds, fetchMarketsByPubkeys, fetchOpenMarkets, fetchPositions, fetchVault, type PositionView } from "@cbm/domain/program/reader";
import { MARKET_STATUS } from "@cbm/domain/program/constants";
import { loadPayer } from "@cbm/domain/solana/payer";
import { navPerShareE6 } from "@cbm/domain/vault/math";
import { tauS } from "@cbm/domain/rules/market";
import { CRANK_MAX_FAILURES, capReached, countRpc, planCrank, planSweep, rpcMethodOf, rpcStatsText, type RpcStats } from "./rules.ts";
import type { BattleSummary, TickPayload, VoidReason } from "@cbm/domain/types";
import { recordTradesFromChain } from "@cbm/db/ingest";
import { insertVaultSnapshot } from "@cbm/db/queries/engine";
import * as metrics from "../oracle/metrics.ts";
import type { ChainMarket, Keeper, SettleResult } from "./types.ts";

const PRIORITY_FEE_MICROLAMPORTS = 20_000;
const SEND_CONCURRENCY = Number(process.env.KEEPER_SEND_CONCURRENCY || 2);
/** Mindestabstand zwischen zwei RPC-Sends (Helius-Devnet drosselt bei ~10 Anfragen/s hart). */
const SEND_MIN_GAP_MS = Number(process.env.KEEPER_SEND_GAP_MS || 500);
/** Deckel gleichzeitig offener On-Chain-Märkte (Ticks skalieren linear damit). */
const MAX_OPEN_MARKETS = env.KEEPER_MAX_OPEN;
const BLOCKHASH_TTL_MS = 15_000;
const SNAPSHOT_MS = 5 * 60_000;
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

/** Connection mit Zähler je Key und JSON-RPC-Methode (eigenes fetch der web3.js-Connection). */
const countingConnection = (url: string, key: string, stats: RpcStats): Connection =>
  new Connection(url, {
    commitment: "confirmed",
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

export class SolanaKeeper implements Keeper {
  private readonly rpcStats: RpcStats = {};
  private readonly connection = countingConnection(solanaDevnetRpcUrl(), "key1", this.rpcStats);
  private readonly payer = loadPayer();
  private readonly program = createBattleProgram(this.connection, this.payer);
  private readonly ops = createKeeperOps(this.connection, this.program, this.payer, new PublicKey(env.TEST_USDC_MINT!));
  private readonly chains = new Map<string, Promise<void>>();
  private readonly latestTick = new Map<string, TickPayload>();
  /** Tick-/Halt-Sends rotieren über alle RPC-Keys; jeder Key hat sein eigenes Limit und seine eigene Drossel. */
  private readonly lanes = solanaDevnetRpcUrls().map((url, i) => ({ connection: i === 0 ? this.connection : countingConnection(url, `key${i + 1}`, this.rpcStats), sem: new Semaphore(SEND_CONCURRENCY, SEND_MIN_GAP_MS) }));
  private lane = 0;
  /** open/resolve/void/crank gehen über den primären Key und teilen sich dessen Drossel mit den Ticks. */
  private get sem() {
    return this.lanes[0]!.sem;
  }
  private readonly openMarkets = new Set<string>();
  /** offene Märkte anderer Prozesse laut letztem Sweep (Redeploy-Überlappung): zählen mit gegen den Deckel */
  private foreignOpen = 0;
  /** laufende resolve/void, für drain() beim Herunterfahren */
  private readonly inFlight = new Set<Promise<unknown>>();
  private readonly crankFailures = new Map<string, number>();
  private cranking = false;
  private blockhash: { value: string; at: number } | null = null;
  private readonly snapshotTimer: NodeJS.Timeout;
  private staleTimer: NodeJS.Timeout | null = null;
  private sweeping = false;
  /** openMarket wartet, bis das Aufräumen verwaister Märkte durch ist (sonst füllt sich der Vault-Deckel). */
  private readonly ready: Promise<void>;

  constructor() {
    if (!env.TEST_USDC_MINT) throw new Error("TEST_USDC_MINT fehlt");
    console.log(`[keeper] solana · ${this.payer.publicKey.toBase58()} · ${this.lanes.length} RPC-Keys · concurrency ${SEND_CONCURRENCY}/Key · gap ${SEND_MIN_GAP_MS} ms · max open ${MAX_OPEN_MARKETS}`);
    this.snapshotTimer = setInterval(() => void this.snapshotVault(), SNAPSHOT_MS);
    this.ready = this.voidStaleMarkets().then(() => {
      this.staleTimer = setInterval(() => void this.voidStaleMarkets().then(() => this.crankUnclaimed()), STALE_SWEEP_MS);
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
            await this.sem.run(() => this.ops.voidMarket(m.battleId, VOID_REASON_CODE.unreachable));
            await this.recordClaims(await this.sem.run(() => this.ops.crankClaims(m.battleId)));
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
          await this.recordClaims(await this.sem.run(() => this.ops.crankClaims(m.battleId, byMarket.get(m.pubkey))));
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
  }

  /** Bis zu SETTLE_ATTEMPTS Versuche. „MarketFinalized“ heißt: ein früherer Versuch ist doch gelandet. */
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

  private enqueue(battleId: string, job: () => Promise<void>): Promise<void> {
    const prev = this.chains.get(battleId) ?? Promise.resolve();
    const next = prev.then(job, job);
    this.chains.set(battleId, next);
    return next;
  }

  private async recentBlockhash(): Promise<string> {
    if (!this.blockhash || Date.now() - this.blockhash.at > BLOCKHASH_TTL_MS) {
      const { blockhash } = await this.connection.getLatestBlockhash("confirmed");
      this.blockhash = { value: blockhash, at: Date.now() };
    }
    return this.blockhash.value;
  }

  /** Senden ohne Bestätigung und ohne Preflight (ein Fehler zeigt sich am nächsten Tick). Bei mehreren Keys bleiben
   *  Ticks und Halts auf den Keys ab 2, damit open/resolve/void/crank auf Key 1 nie hinter Ticks warten
   *  (Befund 05.09.2026: Auflösung kam 1:44 nach dem Ergebnis, weil sie in der Tick-Warteschlange stand). */
  private sendUnconfirmed(ixs: Parameters<Transaction["add"]>): Promise<string> {
    const tickLanes = this.lanes.length > 1 ? this.lanes.slice(1) : this.lanes;
    const lane = tickLanes[this.lane++ % tickLanes.length]!;
    return lane.sem.run(async () => {
      const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: PRIORITY_FEE_MICROLAMPORTS }), ...ixs);
      tx.recentBlockhash = await this.recentBlockhash();
      tx.feePayer = this.payer.publicKey;
      tx.sign(this.payer);
      try {
        return await lane.connection.sendRawTransaction(tx.serialize(), { skipPreflight: true, maxRetries: 1 });
      } catch (e) {
        if (firstLine(e).includes("429")) {
          metrics.inc("rpc_429");
          lane.sem.pause(RATE_LIMIT_PAUSE_MS);
        }
        throw e;
      }
    });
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
    const sig = await this.sem.run(() =>
      this.ops.openMarket({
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

  postTick(battleId: string, tick: TickPayload): Promise<void> {
    this.latestTick.set(battleId, tick);
    return this.enqueue(battleId, async () => {
      const latest = this.latestTick.get(battleId);
      if (!latest || latest.tickId !== tick.tickId) {
        metrics.inc("keeper_tick_coalesced");
        return; // ein neuerer Tick übernimmt
      }
      this.latestTick.delete(battleId);
      const ix = await postTickIx(this.program, this.payer.publicKey, BigInt(battleId), {
        scoreA: latest.scoreA,
        scoreB: latest.scoreB,
        tauS: latest.tauS,
        pModelBps: latest.pModelBps,
        tickId: latest.tickId,
      });
      await this.sendUnconfirmed([ix]);
      metrics.inc("keeper_tick");
    });
  }

  suspend(battleId: string): Promise<void> {
    return this.halt(battleId, true);
  }

  resume(battleId: string): Promise<void> {
    return this.halt(battleId, false);
  }

  /** Halt-Zustand entscheidet über Handelbarkeit: nicht fire-and-forget wie Ticks, sondern mit Wiederholung. */
  private halt(battleId: string, halted: boolean): Promise<void> {
    return this.enqueue(battleId, async () => {
      const ix = await setHaltIx(this.program, this.payer.publicKey, BigInt(battleId), halted);
      await this.withRetry(halted ? "suspend" : "resume", battleId, () => this.sendUnconfirmed([ix]));
      metrics.inc(halted ? "keeper_suspend" : "keeper_resume");
    });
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
    this.latestTick.delete(battleId);
    await this.enqueue(battleId, async () => {});
    try {
      const signature = await this.withRetry("resolve", battleId, () =>
        this.sem.run(() => this.ops.resolve(BigInt(battleId), winner === "A" ? WINNER.A : WINNER.B, BigInt(scoreA), BigInt(scoreB), endMs)),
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
    this.latestTick.delete(battleId);
    await this.enqueue(battleId, async () => {});
    try {
      const sig = await this.withRetry("void", battleId, () => this.sem.run(() => this.ops.voidMarket(BigInt(battleId), VOID_REASON_CODE[reason] ?? 0)));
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
    const sigs = await this.sem.run(() => this.ops.crankClaims(BigInt(battleId)));
    metrics.inc("keeper_crank", sigs.length);
    if (sigs.length) console.log(`[keeper] crank ${battleId} ${sigs.length} tx`);
    await this.recordClaims(sigs);
  }

  /** Wer sendet, schreibt: Claim-Events der Crank-Transaktionen ins Read-Model (Portfolio, Leaderboard). */
  private async recordClaims(sigs: string[]) {
    for (const sig of sigs) {
      await recordTradesFromChain(this.connection, sig).catch((e) => console.warn(`[keeper] claims nicht gespeichert ${sig.slice(0, 12)}…: ${firstLine(e)}`));
    }
  }
}
