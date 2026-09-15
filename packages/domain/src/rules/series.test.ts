import { describe, expect, it } from 'vitest';
import { SERIES_POINTS, condense } from './series.ts';

describe('condense', () => {
  it('höchstens 60 Punkte, erster und letzter bleiben; kurze Reihen unverändert', () => {
    const short = [1, 2, 3];
    expect(condense(short)).toEqual(short);
    const long = Array.from({ length: 1_000 }, (_, i) => i);
    const c = condense(long);
    expect(c.length).toBe(SERIES_POINTS);
    expect(c[0]).toBe(0);
    expect(c[SERIES_POINTS - 1]).toBe(999);
  });
});
