import { describe, expect, it } from 'vitest';
import { demoFixture } from '../../lib/fixtures.ts';
import { minOut, previewBuy, previewSell } from './quote.ts';

describe('quote', () => {
  const { market } = demoFixture(1_700_000_000_000);

  it('Kauf-Vorschau: Anteile > Einsatz bei Preis < 1, Auszahlung = Anteile, Gebühr aus feeBps', () => {
    const p = previewBuy(market, 'A', 25_000_000n)!;
    expect(p.ok).toBe(true);
    expect(p.sharesE6).toBeGreaterThan(25_000_000n); // P(A) ≈ 0,6 ⇒ mehr Anteile als tUSDC
    expect(p.payoutE6).toBe(p.sharesE6);
    expect(p.feeE6).toBe((25_000_000n * BigInt(market.feeBps) + 9_999n) / 10_000n);
    expect(p.avgPriceBps).toBeGreaterThan(market.priceABps); // Slippage nach oben
  });

  it('Verkauf der gerade gekauften Anteile bringt weniger als den Einsatz (Gebühr + Slippage)', () => {
    const buy = previewBuy(market, 'B', 50_000_000n)!;
    const sell = previewSell(market, 'B', buy.sharesE6)!;
    expect(sell.payoutE6).toBeLessThan(50_000_000n);
    expect(sell.payoutE6).toBeGreaterThan(45_000_000n);
  });

  it('zu großer Trade wird abgelehnt, minOut zieht Toleranz ab', () => {
    const p = previewBuy(market, 'A', 5_000_000_000_000n)!;
    expect(p.ok).toBe(false);
    expect(p.reason).toBe('trade_too_large');
    expect(minOut(10_000_000n, 200n)).toBe(9_800_000n);
    expect(previewBuy(market, 'A', 0n)).toBeNull();
  });
});
