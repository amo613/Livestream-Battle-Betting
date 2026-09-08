// In-Memory-Spiegel eines Markts: derselbe CPMM wie on-chain (PLAN.md §3.2, §13), gefüttert mit Oracle-Ticks.
// Die Chain kennt den Modellpreis erst, wenn ein Trade den signierten Tick mitbringt. Der Spiegel hält deshalb zwei
// Stände: `base` ist der Chain-Stand (Reserven nach dem letzten Tick, den die Chain angewendet hat, plus Trades), und
// der aktuelle Oracle-Tick wird darauf projiziert, genau so, wie das Programm ihn beim nächsten Trade anwenden würde.
// Damit ist der angezeigte Preis der Preis, den ein Trade jetzt bekäme (Kreuzprobe in tests/battle).
import { BATTLE_T, BPS, SUSPEND_TAU_S, applyTick, feeBps, priceABps, reservesFor, type Reserves } from "@cbm/domain/pricing/cpmm";
import { DEFAULT_MODEL, averageRate, pModelBps, toBps, type ModelParams } from "@cbm/domain/pricing/model";
import { CONFIG_PARAMS } from "@cbm/domain/program/constants";
import type { SignedTickFields } from "@cbm/domain/program/signed-tick";
import type { BattleTick, MarketState, MarketStatus, VoidReason } from "@cbm/domain/types";

// Gebühren und Hausdeckel: EINE Quelle (packages/domain/program/constants), dieselben Werte wie im Config-Account.
const FEE_BASE_BPS = BigInt(CONFIG_PARAMS.feeBaseBps);
const FEE_RAMP_BPS = BigInt(CONFIG_PARAMS.feeRampBps);
const E_MAX_BPS = BigInt(CONFIG_PARAMS.eMaxBps);
const MAX_HISTORY = 400;
/** Kein Oracle-Tick seit so langer Zeit (5 Polls): nichts signieren, sonst handelt jemand zu einem veralteten Preis. */
export const TICK_STALE_MS = 10_000;

interface ChainBase {
  reserves: Reserves;
  l: bigint;
  tickId: bigint;
}

/** Der Oracle-Tick, den die Engine auf Anfrage signiert (ohne issuedTs, das kommt beim Signieren). */
export type CurrentTick = Omit<SignedTickFields, "issuedTs"> & { t: number };

export class MarketMirror {
  status: MarketStatus = "open";
  winner: "A" | "B" | null = null;
  voidReason: VoidReason | null = null;
  /** Chain-Stand (open, Trades, syncFromChain) */
  private base: ChainBase;
  current: CurrentTick;
  /** Handelsbuch, nur vom Chain-Abgleich gefüllt (Trades sieht der Spiegel sonst nicht). */
  book = { sharesOutA: 0n, sharesOutB: 0n, collateralIn: 0n, housePaid: 0n, costBasisTotal: 0n };
  readonly priceHistory: { t: number; pA: number }[] = [];

  constructor(
    readonly battleId: string,
    readonly pubkey: string,
    readonly l0: bigint,
    readonly p0: number,
    /** Battle-Dauer wie im Market-Account (inkl. Verlängerung): T für L(τ), Gewichtung und Gebührenrampe, wie im Programm */
    readonly durationS: number,
    tauS: number,
    openedAt: number,
    private readonly model: ModelParams = DEFAULT_MODEL,
  ) {
    const p0Bps = toBps(p0);
    this.base = { reserves: reservesFor(l0, BigInt(p0Bps)), l: l0, tickId: 0n };
    this.current = { battleId: BigInt(battleId), tickId: 0n, tauS, scoreA: 0n, scoreB: 0n, pModelBps: p0Bps, t: openedAt };
    this.priceHistory.push({ t: openedAt, pA: this.priceABps });
  }

  /** Reserven, die ein Trade mit dem aktuellen Tick vorfände: Chain-Stand plus einmal angewendeter Tick. */
  private projected(): { reserves: Reserves; l: bigint } {
    if (this.current.tickId <= this.base.tickId) return this.base;
    const r = applyTick(this.l0, this.current.tauS, this.durationS, BigInt(this.current.pModelBps), this.base.reserves);
    return { reserves: r.reserves, l: r.l };
  }

  get reserves(): Reserves {
    return this.projected().reserves;
  }

  get l(): bigint {
    return this.projected().l;
  }

  get priceABps(): number {
    return Number(priceABps(this.reserves));
  }

  get pModelBps(): number {
    return this.current.pModelBps;
  }

  get tauS(): number {
    return this.current.tauS;
  }

  get tickId(): bigint {
    return this.current.tickId;
  }

  get open(): boolean {
    return this.status === "open" || this.status === "suspended";
  }

  /** Neuer Oracle-Tick: wird zum aktuellen, signierbaren Tick; nur die Uhr (τ < 8 s) pausiert den Handel. */
  tick(tick: BattleTick): void {
    if (!this.open) return;
    const rate = averageRate(tick.scoreA, tick.scoreB, tick.tauS, this.model.tS);
    const pm = pModelBps({ scoreA: tick.scoreA, scoreB: tick.scoreB, tauS: tick.tauS, ratePerS: rate, p0: this.p0, params: this.model });
    this.current = { battleId: this.current.battleId, tickId: this.current.tickId + 1n, tauS: tick.tauS, scoreA: BigInt(tick.scoreA), scoreB: BigInt(tick.scoreB), pModelBps: pm, t: tick.t };
    this.status = tick.tauS < SUSPEND_TAU_S ? "suspended" : "open";
    this.priceHistory.push({ t: tick.t, pA: this.priceABps });
    if (this.priceHistory.length > MAX_HISTORY) this.priceHistory.shift();
  }

  /** Tick, den die Engine jetzt signieren darf: Markt offen, nicht per Uhr pausiert, und der Oracle-Tick ist frisch. */
  signable(nowMs: number): CurrentTick | null {
    return this.status === "open" && this.current.tickId > 0n && nowMs - this.current.t <= TICK_STALE_MS ? this.current : null;
  }

  /**
   * Chain-Stand übernehmen: Trades anderer und den Tick, den der letzte Trade angewendet hat, kennt nur die Chain.
   * Ohne Abgleich weicht die Vorschau ab und Verkäufe scheitern an min_out (Befund 04.09.2026).
   * tickId zählt nur nach oben: liegt die Chain vorn (Trade mit unserem neuesten Tick), ziehen wir nach.
   */
  syncFromChain(c: { rA: bigint; rB: bigint; l: bigint; tickId: bigint; sharesOutA: bigint; sharesOutB: bigint; collateralIn: bigint; housePaid: bigint; costBasisTotal: bigint; halted?: boolean }) {
    this.base = { reserves: { rA: c.rA, rB: c.rB }, l: c.l, tickId: c.tickId };
    if (c.tickId > this.current.tickId) this.current = { ...this.current, tickId: c.tickId };
    this.book = { sharesOutA: c.sharesOutA, sharesOutB: c.sharesOutB, collateralIn: c.collateralIn, housePaid: c.housePaid, costBasisTotal: c.costBasisTotal };
    // Ein Admin-Halt auf der Chain gilt: dann wird kein Tick signiert und die UI zeigt "paused".
    if (c.halted !== undefined && this.open) this.status = c.halted ? "suspended" : this.current.tauS < SUSPEND_TAU_S ? "suspended" : "open";
  }

  resolve(winner: "A" | "B") {
    this.status = "resolved";
    this.winner = winner;
  }

  void(reason: VoidReason) {
    this.status = "void";
    this.voidReason = reason;
  }

  get feeBps(): number {
    return Number(feeBps(this.current.tauS, this.durationS, FEE_BASE_BPS, FEE_RAMP_BPS));
  }

  snapshot(): MarketState {
    const { reserves, l } = this.projected();
    return {
      battleId: this.battleId,
      pubkey: this.pubkey,
      status: this.status,
      priceABps: Number(priceABps(reserves)),
      pModelBps: this.current.pModelBps,
      tickId: Number(this.current.tickId),
      tauS: this.current.tauS,
      l,
      rA: reserves.rA,
      rB: reserves.rB,
      sharesOutA: this.book.sharesOutA,
      sharesOutB: this.book.sharesOutB,
      collateralIn: this.book.collateralIn,
      housePaid: this.book.housePaid,
      costBasisTotal: this.book.costBasisTotal,
      eMax: (this.l0 * E_MAX_BPS) / BPS,
      feeBps: this.feeBps,
      winner: this.winner,
      priceHistory: this.priceHistory,
    };
  }
}

export { BATTLE_T };
