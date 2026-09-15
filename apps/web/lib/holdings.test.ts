import { describe, expect, it } from 'vitest';
import { AUTO_PAYOUT_GRACE_MS, closedFromTrades, heldSidesOf, payoutState, positionRows, realizedOutcome } from './holdings.ts';

const market = (status: number, winner = 0) => ({ battleId: '42', status, winner });
const pos = (sharesA: bigint, sharesB: bigint, costBasisA: bigint, costBasisB: bigint) => ({ sharesA, sharesB, costBasisA, costBasisB });

describe('positionRows', () => {
  it('offener Markt: eine Zeile je gehaltener Seite mit ihrem Einstand, nichts abholbar', () => {
    expect(positionRows(pos(0n, 37_180_000n, 0n, 24_320_000n), market(0))).toEqual([
      { battleId: '42', side: 'B', sharesE6: '37180000', costBasisE6: '24320000', claimableE6: null, claimed: false, marketStatus: 'open', winner: null, finalizedMs: null },
    ]);
  });
  it('beide Seiten gehalten: zwei Zeilen, Einstand je Seite (Fall vom 04.09.2026: 50 auf A, 125 auf B)', () => {
    const rows = positionRows(pos(102_490_000n, 229_800_000n, 49_500_000n, 123_750_000n), market(0));
    expect(rows.map((r) => [r.side, r.sharesE6, r.costBasisE6])).toEqual([
      ['A', '102490000', '49500000'],
      ['B', '229800000', '123750000'],
    ]);
  });
  it('aufgelöst: Gewinnerseite holt 1 tUSDC je Anteil, Verliererseite 0', () => {
    const rows = positionRows(pos(102_490_000n, 229_800_000n, 49_500_000n, 123_750_000n), market(2, 2));
    expect(rows[0]).toMatchObject({ side: 'A', claimableE6: '0', marketStatus: 'resolved', winner: 'B', finalizedMs: null });
    expect(rows[1]).toMatchObject({ side: 'B', claimableE6: '229800000' });
  });
  it('void: Refund je Seite = ihr Einstand, auch ohne Anteile (A komplett verkauft, B gehalten)', () => {
    const rows = positionRows(pos(0n, 200n, 0n, 99_000_000n), market(3));
    expect(rows).toEqual([expect.objectContaining({ side: 'B', claimableE6: '99000000', marketStatus: 'void' })]);
    expect(positionRows(pos(0n, 0n, 25_000_000n, 0n), market(3))).toEqual([expect.objectContaining({ side: 'A', claimableE6: '25000000' })]);
  });
  it('nichts gehalten, kein Void: keine Zeile', () => {
    expect(positionRows(pos(0n, 0n, 0n, 0n), market(0))).toEqual([]);
    expect(positionRows(pos(0n, 0n, 0n, 0n), market(2, 1))).toEqual([]);
  });
});

describe('payoutState', () => {
  const now = 1_000_000_000;
  it('offen ⇒ null; frisch aufgelöst ⇒ awaiting; nach 2 min ⇒ claimable; geclaimt ⇒ null', () => {
    expect(payoutState({ claimableE6: null, claimed: false, finalizedMs: null }, now)).toBeNull();
    expect(payoutState({ claimableE6: '5000000', claimed: false, finalizedMs: now - 30_000 }, now)).toBe('awaiting');
    expect(payoutState({ claimableE6: '5000000', claimed: false, finalizedMs: now - AUTO_PAYOUT_GRACE_MS }, now)).toBe('claimable');
    expect(payoutState({ claimableE6: '5000000', claimed: false, finalizedMs: null }, now)).toBe('claimable'); // Zeit unbekannt ⇒ nicht warten
    expect(payoutState({ claimableE6: '0', claimed: false, finalizedMs: now }, now)).toBeNull();
    expect(payoutState({ claimableE6: '5000000', claimed: true, finalizedMs: now }, now)).toBeNull();
  });
});

describe('heldSidesOf', () => {
  it('liefert jede verkaufbare Seite eines offenen Markts, sonst nichts', () => {
    const rows = positionRows(pos(1_000_000n, 2_600_000n, 500_000n, 1_670_000n), market(1));
    expect(heldSidesOf(rows)).toEqual([
      { side: 'A', sharesE6: 1_000_000n, costE6: 500_000n },
      { side: 'B', sharesE6: 2_600_000n, costE6: 1_670_000n },
    ]);
    expect(heldSidesOf(positionRows(pos(1n, 0n, 1n, 0n), market(2, 1)))).toEqual([]);
    expect(heldSidesOf([])).toEqual([]);
  });
  it("realizedOutcome: void ist Erstattung, sonst Gewinn/Verlust nach Vorzeichen", () => {
    expect(realizedOutcome('void', 0n)).toBe('void');
    expect(realizedOutcome('void', 5n)).toBe('void');
    expect(realizedOutcome('resolved', 5n)).toBe('profit');
    expect(realizedOutcome('resolved', 0n)).toBe('loss');
    expect(realizedOutcome('resolved', -5n)).toBe('loss');
  });
});

describe('closedFromTrades', () => {
  it('nur Verkäufe mit Einstand werden zu geschlossenen Positionen; Käufe und Verkäufe ohne Einstand nicht', () => {
    const rows = closedFromTrades([
      { side: 'A', kind: 'buy', sharesE6: 111_570_000n, collateralE6: 24_530_000n, t: 1 },
      { side: 'A', kind: 'sell', sharesE6: 111_570_000n, collateralE6: 15_830_000n, costE6: 24_530_000n, t: 2 },
      { side: 'B', kind: 'sell', sharesE6: 1n, collateralE6: 1n, t: 3 },
    ]);
    expect(rows).toEqual([{ side: 'A', sharesE6: 111_570_000n, costE6: 24_530_000n, payoutE6: 15_830_000n, t: 2 }]);
    expect(rows[0]!.payoutE6 - rows[0]!.costE6).toBe(-8_700_000n); // −8.70 wie im Ticket
  });
});
