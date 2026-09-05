// Optimistische Quotes im Client aus dem letzten Markt-Tick (dieselbe Mathe wie das Programm).
import type { MarketState } from '@cbm/domain/types';
import { quoteBuy, quoteSell, type Side } from '@cbm/domain/pricing/cpmm';

const big = (v: bigint | string) => (typeof v === 'string' ? BigInt(v) : v);

const bookOf = (m: MarketState) => ({ sharesOutA: big(m.sharesOutA), sharesOutB: big(m.sharesOutB), collateralIn: big(m.collateralIn), housePaid: big(m.housePaid), costBasisTotal: big(m.costBasisTotal) });
const reservesOf = (m: MarketState) => ({ rA: big(m.rA), rB: big(m.rB) });

export interface BuyPreview {
  sharesE6: bigint;
  feeE6: bigint;
  avgPriceBps: number;
  /** Auszahlung bei Sieg = 1 tUSDC je Anteil */
  payoutE6: bigint;
  ok: boolean;
  reason?: string;
}

export const previewBuy = (m: MarketState, side: Side, amountE6: bigint): BuyPreview | null => {
  if (amountE6 <= 0n) return null;
  const q = quoteBuy(reservesOf(m), bookOf(m), side, amountE6, BigInt(m.feeBps), big(m.l), big(m.eMax));
  return { sharesE6: q.out, feeE6: q.fee, avgPriceBps: Number(q.avgPriceBps), payoutE6: q.out, ok: q.ok, reason: q.reason };
};

export interface SellPreview {
  payoutE6: bigint;
  feeE6: bigint;
  avgPriceBps: number;
  /** false: der Verkauf würde die Haus-Exposure über e_max heben (sell.rs lehnt ab) */
  ok: boolean;
  reason?: string;
}

export const previewSell = (m: MarketState, side: Side, sharesE6: bigint): SellPreview | null => {
  if (sharesE6 <= 0n) return null;
  try {
    const q = quoteSell(reservesOf(m), bookOf(m), side, sharesE6, BigInt(m.feeBps), big(m.eMax));
    return { payoutE6: q.payout, feeE6: q.fee, avgPriceBps: Number((q.gross * 10_000n) / sharesE6), ok: q.ok, reason: q.reason };
  } catch {
    return null; // Pool zu flach für diese Menge
  }
};

/** Slippage-Schutz: Mindestausgabe = Vorschau − Toleranz (bps). */
export const minOut = (previewE6: bigint, toleranceBps: bigint): bigint => (previewE6 * (10_000n - toleranceBps)) / 10_000n;
