import { describe, expect, it } from 'vitest';
import { rowsFromEvents, settlementsFromEvents, touchedMarkets } from './ingest.ts';

const M = 'MarketPubkey111111111111111111111111111111';
const U = 'OwnerPubkey1111111111111111111111111111111';
const traded = (kind: 0 | 1, side: 1 | 2, shares: bigint, gross: bigint, fee: bigint) => ({
  name: 'traded',
  data: { market: M, owner: U, side, kind, shares: shares.toString(), gross: gross.toString(), fee: fee.toString(), priceBps: 6500, tickId: '7', timestamp: '0' },
});
const claimed = (payout: bigint) => ({ name: 'claimed', data: { market: M, owner: U, payout: payout.toString(), timestamp: '0' } });

describe('rowsFromEvents', () => {
  it('Kauf: collateral = gezahlt inkl. Gebühr; Verkauf: collateral = erhalten nach Gebühr', () => {
    const rows = rowsFromEvents([traded(0, 1, 37_180_000n, 25_000_000n, 680_000n), traded(1, 1, 37_180_000n, 24_000_000n, 500_000n)], 'sig', 1_000, () => null);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ sig: 'sig', kind: 'buy', side: 'A', shares: 37_180_000n, collateral: 25_000_000n, price: 6500, tickId: 7, t: 1_000 });
    expect(rows[1]).toMatchObject({ sig: 'sig:2', kind: 'sell', collateral: 23_500_000n });
    // realisiert = erhalten − gezahlt = 23,5 − 25 = −1,5 tUSDC
    expect(rows[1]!.collateral - rows[0]!.collateral).toBe(-1_500_000n);
  });
  it('Claim mit Auszahlung wird Zeile auf der Gewinnerseite, ohne Auszahlung keine Zeile', () => {
    const rows = rowsFromEvents([claimed(0n), claimed(37_180_000n)], 'sig', 1, () => 'B');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ sig: 'sig', kind: 'claim', side: 'B', shares: 37_180_000n, collateral: 37_180_000n, price: 10_000 });
  });
  it('Void-Refund (kein Gewinner) landet als Claim unter A, damit Kauf − Refund = 0 ergibt', () => {
    const rows = rowsFromEvents([traded(0, 2, 10n, 25_000_000n, 500_000n), claimed(25_000_000n)], 'sig', 1, () => null);
    const realized = rows.reduce((s, r) => s + (r.kind === 'buy' ? -r.collateral : r.collateral), 0n);
    expect(realized).toBe(0n);
    expect(rows[1]!.side).toBe('A');
  });
  it('settlementsFromEvents: Sieger 1 ⇒ A, 2 ⇒ B; Void-Code 7 ⇒ unreachable, 5 ⇒ data_gap, unbekannt ⇒ null; andere Events ignoriert', () => {
    const resolved = (winner: number) => ({ name: 'marketResolved', data: { market: M, winner, scoreA: '10', scoreB: '3', obligation: '0', housePnl: '0', timestamp: '0' } });
    const voided = (reason: number) => ({ name: 'marketVoided', data: { market: 'other', reason, refundTotal: '25000000', housePnl: '0', timestamp: '0' } });
    expect(settlementsFromEvents([resolved(1), claimed(1n)])).toEqual([{ market: M, status: 'resolved', winner: 'A', voidReason: null }]);
    expect(settlementsFromEvents([resolved(2)])[0]!.winner).toBe('B');
    expect(settlementsFromEvents([voided(7), voided(5), voided(99)]).map((s) => s.voidReason)).toEqual(['unreachable', 'data_gap', null]);
    expect(settlementsFromEvents([voided(7)])[0]).toMatchObject({ market: 'other', status: 'void', winner: null });
    expect(settlementsFromEvents([traded(0, 1, 1n, 1n, 0n), { name: 'tickPosted', data: { market: M } }])).toEqual([]);
  });
  it('touchedMarkets nennt jeden Markt einmal', () => {
    expect(touchedMarkets([traded(0, 1, 1n, 1n, 0n), claimed(1n), { name: 'tickPosted', data: { market: 'other' } }])).toEqual([M]);
  });
});
