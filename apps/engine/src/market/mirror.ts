// In-Memory-Spiegel eines Markts: derselbe CPMM wie on-chain (PLAN.md §3.2), gefüttert mit Oracle-Ticks.
// Reserven ändern sich nur bei geposteten Ticks (Throttle §2 Schritt 5); τ und Gebühr sind abgeleitet.
import { BATTLE_T, BPS, SUSPEND_TAU_S, applyTick, feeBps, priceABps, reservesFor, type Reserves } from "@cbm/domain/pricing/cpmm";
import { DEFAULT_MODEL, averageRate, pModelBps, toBps, type ModelParams } from "@cbm/domain/pricing/model";
import { CONFIG_PARAMS } from "@cbm/domain/program/constants";
import type { BattleTick, MarketState, MarketStatus, TickPayload, VoidReason } from "@cbm/domain/types";

// Gebühren und Hausdeckel: EINE Quelle (packages/domain/program/constants), dieselben Werte wie im Config-Account.
const FEE_BASE_BPS = BigInt(CONFIG_PARAMS.feeBaseBps);
const FEE_RAMP_BPS = BigInt(CONFIG_PARAMS.feeRampBps);
const E_MAX_BPS = BigInt(CONFIG_PARAMS.eMaxBps);
const POST_MIN_DELTA_BPS = 100; // 1 Punkt
const POST_MAX_INTERVAL_MS = 10_000; // 20 Märkte ⇒ max. 2 Sends/s; bei 5 s lief Helius-Devnet in 429-Stürme (1069 in 32 min am 05.09.2026)
const MAX_HISTORY = 400;

export interface TickOutcome {
  post: TickPayload | null;
  suspend: boolean;
  resume: boolean;
}

export class MarketMirror {
  status: MarketStatus = "open";
  winner: "A" | "B" | null = null;
  voidReason: VoidReason | null = null;
  reserves: Reserves;
  l: bigint;
  pModelBps: number;
  tauS: number;
  tickId = 0n;
  lastTickAt: number;
  /** Handelsbuch, nur vom Chain-Abgleich gefüllt (Trades sieht der Spiegel sonst nicht). */
  book = { sharesOutA: 0n, sharesOutB: 0n, collateralIn: 0n, housePaid: 0n, costBasisTotal: 0n };
  readonly priceHistory: { t: number; pA: number }[] = [];
  private lastPost: { t: number; pModelBps: number } | null = null;

  constructor(
    readonly battleId: string,
    readonly pubkey: string,
    readonly l0: bigint,
    readonly p0: number,
    tauS: number,
    openedAt: number,
    private readonly model: ModelParams = DEFAULT_MODEL,
  ) {
    this.pModelBps = toBps(p0);
    this.reserves = reservesFor(l0, BigInt(this.pModelBps));
    this.l = l0;
    this.tauS = tauS;
    this.lastTickAt = openedAt;
    this.priceHistory.push({ t: openedAt, pA: Number(priceABps(this.reserves)) });
  }

  get priceABps(): number {
    return Number(priceABps(this.reserves));
  }

  get open(): boolean {
    return this.status === "open" || this.status === "suspended";
  }

  tick(tick: BattleTick): TickOutcome {
    if (!this.open) return { post: null, suspend: false, resume: false };
    this.tauS = tick.tauS;
    this.lastTickAt = tick.t;

    const rate = averageRate(tick.scoreA, tick.scoreB, tick.tauS, this.model.tS);
    const pm = pModelBps({ scoreA: tick.scoreA, scoreB: tick.scoreB, tauS: tick.tauS, ratePerS: rate, p0: this.p0, params: this.model });
    // Nur die Uhr pausiert den Handel. Der frühere Halt bei Score-Sprüngen brachte nichts: der Tick mit dem
    // neuen Preis geht im selben Poll raus, und die Chain lehnt Trades gegen den alten Tick ohnehin ab (StaleTick).
    // Er kostete je Sprung zwei Sends (halt + resume), die im Rate-Limit verloren gingen und Märkte on-chain
    // gehalten ließen, während die UI "open" zeigte (05.09.2026, 8 set_halt in 3 min auf einem Markt).
    const halt = tick.tauS < SUSPEND_TAU_S;
    let suspend = false;
    let resume = false;
    if (halt && this.status === "open") {
      this.status = "suspended";
      suspend = true;
    } else if (!halt && this.status === "suspended") {
      this.status = "open";
      resume = true;
    }

    let post: TickPayload | null = null;
    const due = !this.lastPost || Math.abs(pm - this.lastPost.pModelBps) >= POST_MIN_DELTA_BPS || tick.t - this.lastPost.t >= POST_MAX_INTERVAL_MS;
    if (due) {
      const r = applyTick(this.l0, tick.tauS, this.model.tS, BigInt(pm), this.reserves);
      this.reserves = r.reserves;
      this.l = r.l;
      this.pModelBps = pm;
      this.tickId += 1n;
      this.lastPost = { t: tick.t, pModelBps: pm };
      this.priceHistory.push({ t: tick.t, pA: this.priceABps });
      if (this.priceHistory.length > MAX_HISTORY) this.priceHistory.shift();
      post = { scoreA: BigInt(tick.scoreA), scoreB: BigInt(tick.scoreB), tauS: tick.tauS, pModelBps: pm, tickId: this.tickId };
    }
    return { post, suspend, resume };
  }

  /**
   * Chain-Stand übernehmen: Trades anderer, verworfene oder verlorene Ticks kennt nur die Chain.
   * Ohne Abgleich weicht die Vorschau ab und Verkäufe scheitern an min_out (Befund 04.09.2026).
   * tickId bleibt lokal: sie zählt nur nach oben und muss on-chain immer neuer sein.
   */
  syncFromChain(c: { rA: bigint; rB: bigint; l: bigint; sharesOutA: bigint; sharesOutB: bigint; collateralIn: bigint; housePaid: bigint; costBasisTotal: bigint; halted?: boolean }) {
    this.reserves = { rA: c.rA, rB: c.rB };
    this.l = c.l;
    this.book = { sharesOutA: c.sharesOutA, sharesOutB: c.sharesOutB, collateralIn: c.collateralIn, housePaid: c.housePaid, costBasisTotal: c.costBasisTotal };
    // Handelbar ist, was die Chain sagt: ein verlorenes set_halt (429) ließ die UI "Trading open" zeigen, während
    // jeder Kauf mit MarketHalted scheiterte. Der nächste Tick sendet dann automatisch das fehlende suspend/resume.
    if (c.halted !== undefined && this.open) this.status = c.halted ? "suspended" : "open";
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
    return Number(feeBps(this.tauS, this.model.tS, FEE_BASE_BPS, FEE_RAMP_BPS));
  }

  snapshot(): MarketState {
    return {
      battleId: this.battleId,
      pubkey: this.pubkey,
      status: this.status,
      priceABps: this.priceABps,
      pModelBps: this.pModelBps,
      tickId: Number(this.tickId),
      tauS: this.tauS,
      l: this.l,
      rA: this.reserves.rA,
      rB: this.reserves.rB,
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
