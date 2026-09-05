import { describe, expect, it } from 'vitest';
import { expectedA, marginMultiplier, priorFromRatings, updateElo } from './elo.ts';

describe('elo', () => {
  it('gleiche Ratings ⇒ 50 %; +200 ⇒ 75,97 %', () => {
    expect(expectedA(1500, 1500)).toBeCloseTo(0.5, 9);
    expect(expectedA(1700, 1500)).toBeCloseTo(0.7597, 4);
  });
  it('Prior klammert auf 20..80 %', () => {
    expect(priorFromRatings(2500, 1500)).toBe(0.8);
    expect(priorFromRatings(1500, 2500)).toBe(0.2);
    expect(priorFromRatings(1500, 1500)).toBe(0.5);
  });
  it('Margen-Multiplikator: knapp ≈ 1, Kantersieg 1,69, ohne Punkte 1', () => {
    expect(marginMultiplier(1, 10_000)).toBeCloseTo(1.0001, 4);
    expect(marginMultiplier(10_000, 10_000)).toBeCloseTo(1 + Math.log(2), 9);
    expect(marginMultiplier(5_000, 0)).toBe(1);
  });
  it('Update: A gewinnt 9.000:3.000 aus 1500/1500 ⇒ +16,87', () => {
    // exp = 0,5; margin = 6000/12000 = 0,5 ⇒ mult = 1 + ln 1,5 = 1,4055; delta = 24·1,4055·0,5 = 16,866
    const u = updateElo({ ratingA: 1500, ratingB: 1500, winner: 'A', scoreA: 9_000, scoreB: 3_000 });
    expect(u.deltaA).toBeCloseTo(16.866, 2);
    expect(u.ratingA).toBeCloseTo(1516.866, 2);
    expect(u.ratingB).toBeCloseTo(1483.134, 2);
  });
  it('Favorit gewinnt knapp ⇒ kleiner Zuwachs; Außenseiter gewinnt ⇒ großer', () => {
    const fav = updateElo({ ratingA: 1700, ratingB: 1500, winner: 'A', scoreA: 5_100, scoreB: 5_000 });
    const dog = updateElo({ ratingA: 1700, ratingB: 1500, winner: 'B', scoreA: 5_000, scoreB: 5_100 });
    expect(fav.deltaA).toBeGreaterThan(0);
    expect(fav.deltaA).toBeLessThan(6.1); // 24·1,0099·(1−0,7597) = 5,82
    expect(dog.deltaA).toBeLessThan(-18); // 24·1,0099·(0−0,7597) = −18,41
    expect(fav.ratingA + fav.ratingB).toBeCloseTo(3200, 9); // Nullsumme
  });
});
