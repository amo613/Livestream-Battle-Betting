// Virtueller CPMM mit abnehmender Tiefe (PLAN.md §3.2). Alle Beträge in e6 (tUSDC), Preise in bps.
// Diese Datei ist die Referenz für das Anchor-Programm: gleiche Formeln, gleiche Rundung
// (Pool wird immer bevorzugt: Käufer bekommen abgerundet, Verkäufer bekommen abgerundet).
export const BPS = 10_000n;
export const E6 = 1_000_000n;
export const BATTLE_T = 301; // Sekunden, TikTok-Standardbattle
export const SUSPEND_TAU_S = 8;
export const MODEL_ONLY_TAU_S = 15;
export const W0_BPS = 5_000n;
export const P_MIN_BPS = 100n;
export const P_MAX_BPS = 9_900n;
export const L_FLOOR_DIV = 10n; // L nie unter L0/10
export const MAX_TRADE_OF_L_BPS = 1_000n; // 10 % der Tiefe pro Trade

export type Side = 'A' | 'B';

export interface Reserves {
  rA: bigint;
  rB: bigint;
}

/** Ganzzahlige Quadratwurzel (floor), Newton. */
export const isqrt = (n: bigint): bigint => {
  if (n < 0n) throw new RangeError('isqrt of negative');
  if (n < 2n) return n;
  let x = BigInt(Math.floor(Math.sqrt(Number(n))));
  // Newton-Korrektur, weil Number nur 53 Bit trägt
  for (;;) {
    const y = (x + n / x) >> 1n;
    if (y >= x) {
      // konvergiert: prüfen, ob x zu groß/klein ist
      while (x * x > n) x -= 1n;
      while ((x + 1n) * (x + 1n) <= n) x += 1n;
      return x;
    }
    x = y;
  }
};

/** Aufgerundete Quadratwurzel: kleinstes x mit x² ≥ n. */
export const isqrtCeil = (n: bigint): bigint => {
  const f = isqrt(n);
  return f * f === n ? f : f + 1n;
};

export const ceilDiv = (a: bigint, b: bigint): bigint => (a + b - 1n) / b;

export const clampP = (p: bigint): bigint => (p < P_MIN_BPS ? P_MIN_BPS : p > P_MAX_BPS ? P_MAX_BPS : p);

/** Reserven für Tiefe l und Zielpreis p (bps): rA = √(l²·(1−p)/p), rB = ⌈l²/rA⌉, also rA·rB ≥ l². */
export const reservesFor = (l: bigint, pBps: bigint): Reserves => {
  const p = clampP(pBps);
  const l2 = l * l;
  const rA = isqrt((l2 * (BPS - p)) / p);
  const rB = ceilDiv(l2, rA);
  return { rA, rB };
};

/** Preis der Seite A in bps = rB / (rA + rB). */
export const priceABps = ({ rA, rB }: Reserves): bigint => (rB * BPS) / (rA + rB);

export const priceOf = (r: Reserves, side: Side): bigint => (side === 'A' ? priceABps(r) : BPS - priceABps(r));

/** Kauf: netIn (nach Gebühr) geht in die Gegenreserve; Anteile = rX + c − ⌈k / rY'⌉. Invariante k = rA·rB. */
export const buy = (r: Reserves, side: Side, netIn: bigint): { out: bigint; reserves: Reserves } => {
  if (netIn <= 0n) throw new RangeError('netIn must be positive');
  const k = r.rA * r.rB;
  if (side === 'A') {
    const rB = r.rB + netIn;
    const rA = ceilDiv(k, rB);
    return { out: r.rA + netIn - rA, reserves: { rA, rB } };
  }
  const rA = r.rA + netIn;
  const rB = ceilDiv(k, rA);
  return { out: r.rB + netIn - rB, reserves: { rA, rB } };
};

/**
 * Verkauf von s Anteilen der Seite X: löse (rX + s − c)(rY − c) = k nach c (kleinere Wurzel).
 * c = (S − √(S² − 4·((rX+s)·rY − k))) / 2 mit S = rX + s + rY. Die Wurzel wird AUF-, c ABgerundet,
 * damit (rX+s−c)(rY−c) ≥ k bleibt (Pool bevorzugt). Der Pool kann nie geleert werden: c < rY.
 */
export const sell = (r: Reserves, side: Side, shares: bigint): { out: bigint; reserves: Reserves } => {
  if (shares <= 0n) throw new RangeError('shares must be positive');
  const k = r.rA * r.rB;
  const [rX, rY] = side === 'A' ? [r.rA, r.rB] : [r.rB, r.rA];
  const s = rX + shares + rY;
  const prod = (rX + shares) * rY - k;
  const disc = s * s - 4n * prod;
  if (disc < 0n) throw new RangeError('no real solution');
  const c = (s - isqrtCeil(disc)) / 2n;
  if (c <= 0n) throw new RangeError('sell yields nothing');
  if (c >= rY) throw new RangeError('sell would drain the pool');
  const nx = rX + shares - c;
  const ny = rY - c;
  return { out: c, reserves: side === 'A' ? { rA: nx, rB: ny } : { rA: ny, rB: nx } };
};

/** Gebühr in bps: base + ramp·((T−τ)/T)². */
export const feeBps = (tauS: number, tS: number, feeBaseBps: bigint, feeRampBps: bigint): bigint => {
  const tau = BigInt(Math.max(0, Math.min(tauS, tS)));
  const t = BigInt(tS);
  const elapsed = t - tau;
  return feeBaseBps + (feeRampBps * elapsed * elapsed) / (t * t);
};

/** Modellgewicht in bps: w0 + (1−w0)·(T−τ)/T; in den letzten MODEL_ONLY_TAU_S Sekunden 1. */
export const wBps = (tauS: number, tS: number, w0Bps: bigint = W0_BPS): bigint => {
  if (tauS < MODEL_ONLY_TAU_S) return BPS;
  const tau = BigInt(Math.min(tauS, tS));
  const t = BigInt(tS);
  return w0Bps + ((BPS - w0Bps) * (t - tau)) / t;
};

export const pTargetBps = (w: bigint, pModelBps: bigint, pPoolBps: bigint): bigint =>
  clampP((w * pModelBps + (BPS - w) * pPoolBps) / BPS);

/** Tiefe L(τ) = L0·√(τ/T), nie unter L0/10. */
export const lOfTau = (l0: bigint, tauS: number, tS: number): bigint => {
  const tau = BigInt(Math.max(0, Math.min(tauS, tS)));
  const l = isqrt((l0 * l0 * tau) / BigInt(tS));
  const floor = l0 / L_FLOOR_DIV;
  return l < floor ? floor : l;
};

/** Ein Oracle-Tick: neue Tiefe, Zielpreis aus Modell + Pool, Reserven neu setzen. */
export const applyTick = (
  l0: bigint,
  tauS: number,
  tS: number,
  pModelBps: bigint,
  current: Reserves,
): { l: bigint; pTarget: bigint; reserves: Reserves } => {
  const l = lOfTau(l0, tauS, tS);
  const pTarget = pTargetBps(wBps(tauS, tS), clampP(pModelBps), priceABps(current));
  return { l, pTarget, reserves: reservesFor(l, pTarget) };
};

/** Nettoeinzahlung nach Gebühr: fee = ⌈c·bps/10000⌉ (Trader zahlt auf). */
export const splitFee = (gross: bigint, bps: bigint): { fee: bigint; net: bigint } => {
  const fee = ceilDiv(gross * bps, BPS);
  return { fee, net: gross - fee };
};

/** Haftung des Pools je Seite: Anteile, die 1 zahlen würden, minus das, was im Markt liegt. */
export const liability = (sharesOut: bigint, collateralIn: bigint): bigint =>
  sharesOut > collateralIn ? sharesOut - collateralIn : 0n;

export interface MarketBook {
  sharesOutA: bigint;
  sharesOutB: bigint;
  collateralIn: bigint;
  /** schon aus dem LP-Kapital gezogen (Verkäufe über collateral_in); Teil der Exposure wie in vault.rs */
  housePaid?: bigint;
  /** Σ Kostenbasis (Void-Refund-Pflicht); Teil der Exposure wie in vault.rs */
  costBasisTotal?: bigint;
}

export const maxLiability = (b: MarketBook): bigint => {
  const a = liability(b.sharesOutA, b.collateralIn);
  const bb = liability(b.sharesOutB, b.collateralIn);
  return a > bb ? a : bb;
};

/** Exposure des Hauses wie vault.rs::exposure: house_paid + max(Haftung A, Haftung B, Refund-Lücke). */
export const exposureOf = (b: MarketBook): bigint => {
  const refundGap = (b.costBasisTotal ?? 0n) > b.collateralIn ? (b.costBasisTotal ?? 0n) - b.collateralIn : 0n;
  const worst = maxLiability(b) > refundGap ? maxLiability(b) : refundGap;
  return (b.housePaid ?? 0n) + worst;
};

/** Ein Trade ist zulässig, wenn die Exposure danach ≤ eMax bleibt oder er sie nicht erhöht (buy.rs und sell.rs). */
export const liabilityOk = (before: MarketBook, after: MarketBook, eMax: bigint): boolean => {
  const a = exposureOf(after);
  return a <= eMax || a <= exposureOf(before);
};

/** Komplette Kauf-Quote wie im Programm: Gebühr, Anteile, neue Reserven, neues Buch. */
export const quoteBuy = (
  r: Reserves,
  book: MarketBook,
  side: Side,
  gross: bigint,
  feeBpsNow: bigint,
  l: bigint,
  eMax: bigint,
): { fee: bigint; net: bigint; out: bigint; reserves: Reserves; book: MarketBook; avgPriceBps: bigint; ok: boolean; reason?: string } => {
  const { fee, net } = splitFee(gross, feeBpsNow);
  if (net > (l * MAX_TRADE_OF_L_BPS) / BPS) return { fee, net, out: 0n, reserves: r, book, avgPriceBps: 0n, ok: false, reason: 'trade_too_large' };
  const { out, reserves } = buy(r, side, net);
  const after: MarketBook = {
    sharesOutA: book.sharesOutA + (side === 'A' ? out : 0n),
    sharesOutB: book.sharesOutB + (side === 'B' ? out : 0n),
    collateralIn: book.collateralIn + net,
    housePaid: book.housePaid ?? 0n,
    costBasisTotal: (book.costBasisTotal ?? 0n) + net,
  };
  const ok = liabilityOk(book, after, eMax);
  return { fee, net, out, reserves, book: after, avgPriceBps: out > 0n ? (net * BPS) / out : 0n, ok, reason: ok ? undefined : 'liability_cap' };
};

/**
 * Komplette Verkaufs-Quote: Bruttoerlös aus der Kurve, Gebühr darauf, Auszahlung. Übersteigt der Erlös das
 * Collateral, zieht das Programm die Differenz aus dem LP-Kapital (housePaid). Mit eMax wird derselbe
 * Exposure-Deckel geprüft wie in sell.rs; die Kostenbasis des Verkäufers ist hier unbekannt und bleibt
 * konservativ im Buch (Exposure damit eher zu hoch als zu niedrig).
 */
export const quoteSell = (
  r: Reserves,
  book: MarketBook,
  side: Side,
  shares: bigint,
  feeBpsNow: bigint,
  eMax?: bigint,
): { gross: bigint; fee: bigint; payout: bigint; reserves: Reserves; book: MarketBook; ok: boolean; reason?: string } => {
  const { out: gross, reserves } = sell(r, side, shares);
  const { fee, net: payout } = splitFee(gross, feeBpsNow);
  const draw = gross > book.collateralIn ? gross - book.collateralIn : 0n;
  const after: MarketBook = {
    sharesOutA: book.sharesOutA - (side === 'A' ? shares : 0n),
    sharesOutB: book.sharesOutB - (side === 'B' ? shares : 0n),
    collateralIn: book.collateralIn + draw - gross,
    housePaid: (book.housePaid ?? 0n) + draw,
    costBasisTotal: book.costBasisTotal ?? 0n,
  };
  const ok = eMax === undefined ? true : liabilityOk(book, after, eMax);
  return { gross, fee, payout, reserves, book: after, ok, reason: ok ? undefined : 'liability_cap' };
};
