// LP-Vault-Mathe (PLAN.md §5), Spiegel von programs/battle/src/utils/vault.rs. Alles e6, bigint.
import { BPS, ceilDiv } from '../pricing/cpmm.ts';

export const FEE_ACC_SCALE = 1_000_000_000_000n;
export const WITHDRAW_FEE_BPS = 10n;
export const FIRST_DEPOSIT_MIN = 100_000_000n; // 100 tUSDC

export interface VaultBook {
  ownedLiquidity: bigint;
  totalLocked: bigint;
  totalShares: bigint;
  feePool: bigint;
  accFeePerShare: bigint;
  /** Σ Exposure offener Märkte (worst case), wie LpVault.open_exposure_usd */
  openExposure: bigint;
}

/** NAV = owned − offene Exposure (PLAN §5): Anteile werden nie ohne das Risiko der offenen Märkte bewertet. */
export const nav = (v: VaultBook): bigint => (v.ownedLiquidity > v.openExposure ? v.ownedLiquidity - v.openExposure : 0n);

export const navPerShareE6 = (v: VaultBook): bigint => (v.totalShares === 0n ? 1_000_000n : (nav(v) * 1_000_000n) / v.totalShares);

/** Anteile für eine Einzahlung: erster Einzahler 1:1, sonst amount·total/nav (floor). */
export const sharesForDeposit = (v: VaultBook, amount: bigint): bigint =>
  v.totalShares === 0n ? amount : (amount * v.totalShares) / nav(v);

/** Bruttoauszahlung für Anteile, Withdraw-Gebühr 10 bps (ceil) bleibt im Vault. */
export const withdrawQuote = (v: VaultBook, shares: bigint): { gross: bigint; fee: bigint; payout: bigint } => {
  const gross = (shares * nav(v)) / v.totalShares;
  const fee = ceilDiv(gross * WITHDRAW_FEE_BPS, BPS);
  return { gross, fee, payout: gross - fee };
};

/** Abheben nur bis zum freien Kapital und wenn die Auslastung danach unter dem Gate bleibt. */
export const withdrawAllowed = (v: VaultBook, payout: bigint, maxUtilWithdrawBps: bigint): boolean => {
  const free = v.ownedLiquidity > v.totalLocked ? v.ownedLiquidity - v.totalLocked : 0n;
  if (payout > free) return false;
  const after = v.ownedLiquidity - payout;
  return v.totalLocked * BPS <= after * maxUtilWithdrawBps;
};

/** Markt öffnen nur, wenn total_locked + e_max ≤ owned·max_util_open. */
export const openAllowed = (v: VaultBook, eMax: bigint, maxUtilOpenBps: bigint): boolean =>
  (v.totalLocked + eMax) * BPS <= v.ownedLiquidity * maxUtilOpenBps;

/** Gebühren-Akkumulator: Zuwachs je Anteil für einen LP-Gebührenbetrag. */
export const accFeeIncrement = (lpFee: bigint, totalShares: bigint): bigint => (lpFee * FEE_ACC_SCALE) / totalShares;

export const pendingFees = (shares: bigint, acc: bigint, checkpoint: bigint): bigint =>
  acc <= checkpoint || shares === 0n ? 0n : (shares * (acc - checkpoint)) / FEE_ACC_SCALE;

/** Split einer Handelsgebühr: Protokoll-Anteil (floor) an die Treasury, Rest an LPs. */
export const splitTradeFee = (fee: bigint, protocolShareBps: bigint): { protocol: bigint; lp: bigint } => {
  const protocol = (fee * protocolShareBps) / BPS;
  return { protocol, lp: fee - protocol };
};

/**
 * Abrechnung eines aufgelösten Markts: Gewinner-Anteile zahlen 1:1. Fehlt Geld, kommt es
 * aus owned (Hausverlust), bleibt Geld übrig, geht es an owned (Hausgewinn).
 */
export const resolveDelta = (sharesOutWinner: bigint, collateralIn: bigint): { obligation: bigint; ownedDelta: bigint } => ({
  obligation: sharesOutWinner,
  ownedDelta: collateralIn - sharesOutWinner,
});
