import { describe, expect, it } from 'vitest';
import {
  accFeeIncrement,
  navPerShareE6,
  openAllowed,
  pendingFees,
  resolveDelta,
  sharesForDeposit,
  splitTradeFee,
  withdrawAllowed,
  withdrawQuote,
  type VaultBook,
} from './math.ts';

const v: VaultBook = { ownedLiquidity: 1_250_000_000n, totalLocked: 0n, totalShares: 1_000_000_000n, feePool: 0n, accFeePerShare: 0n, openExposure: 0n };

describe('vault math', () => {
  it('NAV je Anteil 1,25; Einzahlung 500 ⇒ 400 Anteile; leerer Vault 1:1', () => {
    expect(navPerShareE6(v)).toBe(1_250_000n);
    expect(sharesForDeposit(v, 500_000_000n)).toBe(400_000_000n);
    expect(sharesForDeposit({ ...v, totalShares: 0n, ownedLiquidity: 0n }, 500_000_000n)).toBe(500_000_000n);
  });
  it('offene Exposure senkt den NAV: 1250 − 400 = 850 ⇒ 0,85 je Anteil; Einzahlung 500 ⇒ 588,23 Anteile', () => {
    const open = { ...v, openExposure: 400_000_000n };
    expect(navPerShareE6(open)).toBe(850_000n);
    expect(sharesForDeposit(open, 500_000_000n)).toBe(588_235_294n);
    expect(withdrawQuote(open, 400_000_000n).gross).toBe(340_000_000n);
  });
  it('Withdraw: 400 Anteile ⇒ 500 brutto, 0,5 Gebühr (10 bps ceil), 499,5 Auszahlung', () => {
    expect(withdrawQuote(v, 400_000_000n)).toEqual({ gross: 500_000_000n, fee: 500_000n, payout: 499_500_000n });
  });
  it('Withdraw-Gates: freies Kapital und Auslastung 85 %', () => {
    const locked = { ...v, totalLocked: 1_000_000_000n }; // frei = 250
    expect(withdrawAllowed(locked, 250_000_000n, 8_500n)).toBe(false); // danach owned 1000, locked 1000 > 85 %
    expect(withdrawAllowed(locked, 50_000_000n, 8_500n)).toBe(true); // owned 1200 · 0,85 = 1020 ≥ 1000
    expect(withdrawAllowed(locked, 300_000_000n, 8_500n)).toBe(false); // über frei
  });
  it('Markt öffnen: locked + eMax ≤ owned · 70 %', () => {
    expect(openAllowed(v, 875_000_000n, 7_000n)).toBe(true); // 875 = 1250·0,7
    expect(openAllowed(v, 875_000_001n, 7_000n)).toBe(false);
  });
  it('Gebühren-Akkumulator: 10 tUSDC auf 1000 Anteile ⇒ 1e10 je Anteil ⇒ 10 tUSDC abholbar', () => {
    const inc = accFeeIncrement(10_000_000n, 1_000_000_000n);
    expect(inc).toBe(10_000_000_000n);
    expect(pendingFees(1_000_000_000n, inc, 0n)).toBe(10_000_000n);
    expect(pendingFees(250_000_000n, inc, 0n)).toBe(2_500_000n);
    expect(pendingFees(250_000_000n, inc, inc)).toBe(0n);
  });
  it('Gebührensplit 20 % Protokoll', () => {
    expect(splitTradeFee(1_000_000n, 2_000n)).toEqual({ protocol: 200_000n, lp: 800_000n });
    expect(splitTradeFee(3n, 2_000n)).toEqual({ protocol: 0n, lp: 3n });
  });
  it('Resolve: Nutzer netto gewonnen ⇒ Haus zahlt; netto verloren ⇒ Haus gewinnt', () => {
    expect(resolveDelta(190_000_000n, 99_000_000n)).toEqual({ obligation: 190_000_000n, ownedDelta: -91_000_000n });
    expect(resolveDelta(0n, 99_000_000n)).toEqual({ obligation: 0n, ownedDelta: 99_000_000n });
  });
});
