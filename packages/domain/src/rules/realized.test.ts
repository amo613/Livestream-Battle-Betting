import { describe, expect, it } from 'vitest';
import { payoutPending, realizedByMarket, type RealizedTrade } from './realized.ts';

const buy = (market: string, side: 'A' | 'B', shares: number, paid: number): RealizedTrade => ({ market, side, kind: 'buy', shares: BigInt(shares), collateral: BigInt(paid) });
const sell = (market: string, side: 'A' | 'B', shares: number, got: number): RealizedTrade => ({ market, side, kind: 'sell', shares: BigInt(shares), collateral: BigInt(got) });
const claim = (market: string, side: 'A' | 'B', payout: number): RealizedTrade => ({ market, side, kind: 'claim', shares: BigInt(payout), collateral: BigInt(payout) });

describe('realized per market', () => {
  it('offener Markt zählt nicht, auch wenn schon verkauft wurde', () => {
    const t = [buy('m', 'A', 100, 80), sell('m', 'A', 50, 45)];
    expect(payoutPending(t, { status: 'open', winner: null })).toBe(true);
    expect(realizedByMarket(t, () => ({ status: 'open', winner: null })).size).toBe(0);
  });
  it('aufgelöst, Gewinnerseite noch nicht ausgezahlt ⇒ ausstehend; nach dem Claim realisiert', () => {
    const before = [buy('m', 'A', 100, 80)];
    expect(payoutPending(before, { status: 'resolved', winner: 'A' })).toBe(true);
    const after = [...before, claim('m', 'A', 100)];
    expect(payoutPending(after, { status: 'resolved', winner: 'A' })).toBe(false);
    expect(realizedByMarket(after, () => ({ status: 'resolved', winner: 'A' })).get('m')).toBe(20n); // 100 − 80
  });
  it('aufgelöst, nur Verliererseite gehalten ⇒ sofort realisiert als Verlust', () => {
    const t = [buy('m', 'B', 100, 80)];
    expect(payoutPending(t, { status: 'resolved', winner: 'A' })).toBe(false);
    expect(realizedByMarket(t, () => ({ status: 'resolved', winner: 'A' })).get('m')).toBe(-80n);
  });
  it('vor der Auflösung komplett verkauft ⇒ nichts auszuzahlen, Gewinn steht', () => {
    const t = [buy('m', 'A', 100, 80), sell('m', 'A', 100, 90)];
    expect(payoutPending(t, { status: 'resolved', winner: 'A' })).toBe(false);
    expect(realizedByMarket(t, () => ({ status: 'resolved', winner: 'A' })).get('m')).toBe(10n);
  });
  it('void: Erstattung steht aus, bis ein Claim gebucht ist', () => {
    const t = [buy('m', 'A', 100, 80), buy('m', 'B', 10, 5)];
    expect(payoutPending(t, { status: 'void', winner: null })).toBe(true);
    const after = [...t, claim('m', 'A', 85)];
    expect(payoutPending(after, { status: 'void', winner: null })).toBe(false);
    expect(realizedByMarket(after, () => ({ status: 'void', winner: null })).get('m')).toBe(0n); // 85 − 80 − 5
  });
  it('unbekannter Markt wird übersprungen', () => {
    expect(realizedByMarket([buy('x', 'A', 1, 1)], () => undefined).size).toBe(0);
  });
});
