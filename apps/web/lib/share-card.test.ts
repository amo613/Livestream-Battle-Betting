import { describe, expect, it } from 'vitest';
import { SERIES_POINTS, condense, shareCardData, type ShareBattle, type ShareTrade } from './share-card.ts';

const battle: ShareBattle = {
  battleId: '42',
  status: 'resolved',
  winner: 'A',
  finalScoreA: 12_340,
  finalScoreB: 8_120,
  endMs: 1_000_000,
  creatorA: { displayId: 'alpha', nickname: 'Alpha', avatar: null },
  creatorB: { displayId: 'beta', nickname: 'Beta', avatar: null },
};
const T = (side: 'A' | 'B', kind: ShareTrade['kind'], shares: number, collateral: number, t: number): ShareTrade => ({ side, kind, sharesE6: BigInt(shares), collateralE6: BigInt(collateral), t });
const ticks = Array.from({ length: 151 }, (_, i) => ({ t: 700_000 + i * 2_000, pModel: 3_400 + i * 40 })); // 34 % → 94 %

describe('shareCardData', () => {
  it('Kauf 25 zu 34 c ⇒ 73,5 Anteile, Claim 73,5 ⇒ +48,5 tUSDC, +194 %; Verlauf der Gewinnerseite, Einstieg markiert', () => {
    const card = shareCardData(battle, [T('A', 'buy', 73_500_000, 25_000_000, 760_000), T('A', 'claim', 73_500_000, 73_500_000, 1_000_500)], ticks)!;
    expect(card).not.toBeNull();
    expect(card.side).toBe('A');
    expect(card.investedE6).toBe(25_000_000n);
    expect(card.payoutE6).toBe(73_500_000n);
    expect(card.pnlE6).toBe(48_500_000n);
    expect(card.pnlBps).toBe(19_400); // 48,5 / 25 = 194 %
    expect(card.entryPriceBps).toBe(3_401); // 25 / 73,5 = 0,3401
    expect(card.series.length).toBe(SERIES_POINTS);
    expect(card.series[0]).toEqual({ x: 0, p: 3_400 });
    expect(card.series[SERIES_POINTS - 1]).toEqual({ x: 1, p: 9_400 });
    expect(card.entryX).toBeCloseTo(0.2, 5); // 60 s von 300 s
    expect(card.exitPriceBps).toBeNull();
    expect(card.exitX).toBeNull();
    expect(card.settledMs).toBe(1_000_000);
  });
  it('Gewinn durch Verkauf vor dem Ende: Kauf 100 Anteile A für 45, Verkauf für 85 ⇒ +40, +88 %; A verliert das Battle trotzdem', () => {
    const b = { ...battle, winner: 'B' as const };
    const card = shareCardData(b, [T('A', 'buy', 100_000_000, 45_000_000, 760_000), T('A', 'sell', 100_000_000, 85_000_000, 940_000)], ticks)!;
    expect(card).not.toBeNull();
    expect(card.side).toBe('A');
    expect(card.winner).toBe('B');
    expect(card.payoutE6).toBe(0n);
    expect(card.soldE6).toBe(85_000_000n);
    expect(card.pnlE6).toBe(40_000_000n);
    expect(card.pnlBps).toBe(8_888); // 40 / 45
    expect(card.entryPriceBps).toBe(4_500);
    expect(card.exitPriceBps).toBe(8_500);
    expect(card.entryX).toBeCloseTo(0.2, 5);
    expect(card.exitX).toBeCloseTo(0.8, 5); // 240 s von 300 s
    expect(card.series[0]!.p).toBe(3_400); // Verlauf der gehandelten Seite A
  });
  it('Verkauf mit Verlust ⇒ keine Karte; bei beiden Seiten zählt die Seite mit dem größeren Kauf', () => {
    const b = { ...battle, winner: 'B' as const };
    expect(shareCardData(b, [T('A', 'buy', 100_000_000, 45_000_000, 760_000), T('A', 'sell', 100_000_000, 30_000_000, 940_000)], ticks)).toBeNull();
    const card = shareCardData(b, [T('A', 'buy', 10_000_000, 4_000_000, 760_000), T('B', 'buy', 100_000_000, 50_000_000, 770_000), T('B', 'sell', 100_000_000, 80_000_000, 940_000)], ticks)!;
    expect(card.side).toBe('B');
    expect(card.pnlE6).toBe(26_000_000n); // 80 − 54
  });
  it('Verkauf zählt in den Gewinn, nicht in den Einsatz; Seite B spiegelt den Verlauf', () => {
    const b = { ...battle, winner: 'B' as const };
    const card = shareCardData(b, [T('B', 'buy', 100_000_000, 60_000_000, 760_000), T('B', 'sell', 50_000_000, 35_000_000, 800_000), T('B', 'claim', 50_000_000, 50_000_000, 1_000_500)], ticks)!;
    expect(card.investedE6).toBe(60_000_000n); // Einsatz = Käufe brutto
    expect(card.pnlE6).toBe(25_000_000n); // 50 + 35 − 60
    expect(card.pnlBps).toBe(4_166); // 25 / 60 = 41,66 %
    expect(card.series[0]!.p).toBe(6_600); // 10 000 − 3 400
  });
  it('keine Karte bei Void, ohne Claim und Verkauf, bei Verlust oder ohne Gewinner', () => {
    const buy = T('A', 'buy', 73_500_000, 25_000_000, 760_000);
    expect(shareCardData({ ...battle, status: 'void', winner: null }, [buy], ticks)).toBeNull();
    expect(shareCardData(battle, [buy], ticks)).toBeNull(); // noch kein Claim, kein Verkauf
    expect(shareCardData({ ...battle, winner: 'B' }, [T('A', 'buy', 10n as never, 5_000_000, 760_000), T('A', 'claim', 0, 0, 900_000)], ticks)).toBeNull();
    expect(shareCardData(battle, [T('A', 'buy', 100_000_000, 90_000_000, 760_000), T('A', 'claim', 80_000_000, 80_000_000, 900_000)], ticks)).toBeNull(); // Auszahlung < Einsatz
  });
  it('condense: höchstens 60 Punkte, erster und letzter bleiben; kurze Reihen unverändert', () => {
    const short = [1, 2, 3];
    expect(condense(short)).toEqual(short);
    const long = Array.from({ length: 1_000 }, (_, i) => i);
    const c = condense(long);
    expect(c.length).toBe(SERIES_POINTS);
    expect(c[0]).toBe(0);
    expect(c[SERIES_POINTS - 1]).toBe(999);
    expect(shareCardData(battle, [T('A', 'buy', 1_000_000, 500_000, 1), T('A', 'claim', 1_000_000, 1_000_000, 2)], [])!.series).toEqual([]);
  });
});
