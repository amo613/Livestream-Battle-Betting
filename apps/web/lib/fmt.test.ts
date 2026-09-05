import { describe, expect, it } from 'vitest';
import { battleTauS, countdownTone, fmtCents, fmtClock, fmtE6, fmtE6Signed, parseE6 } from './fmt.ts';

describe('fmt', () => {
  it('Preise im Cent-Stil aus bps', () => {
    expect(fmtCents(6400)).toBe('64c');
    expect(fmtCents(6449)).toBe('64c');
    expect(fmtCents(6450)).toBe('65c');
    expect(fmtCents(10_000 - 6400)).toBe('36c');
  });

  it('parseE6 versteht englische Schreibweise (Komma = Tausender), lehnt Unsinn ab', () => {
    expect(parseE6('25')).toBe(25_000_000n);
    expect(parseE6('10.5')).toBe(10_500_000n);
    expect(parseE6('1,000.25')).toBe(1_000_250_000n);
    expect(parseE6('1,000')).toBe(1_000_000_000n);
    expect(parseE6('0.1234567')).toBeNull();
    expect(parseE6('')).toBeNull();
    expect(parseE6('-5')).toBeNull();
    expect(parseE6('abc')).toBeNull();
  });

  it('fmtE6 schneidet ab und formatiert en-US', () => {
    expect(fmtE6(1_234_567_891n)).toBe('1,234.56');
    expect(fmtE6(1_234_567_891n, 0)).toBe('1,234');
    expect(fmtE6(-5_100_000n)).toBe('-5.10');
    expect(fmtE6('25000000', 1)).toBe('25.0');
    expect(fmtE6(null)).toBe('–');
    expect(fmtE6Signed(5_000_000n)).toBe('+5.00');
    expect(fmtE6Signed(0n)).toBe('0.00');
  });

  it('Countdown-Farbschwellen: neutral > 60 s, amber ≤ 60 s, rot ≤ 10 s', () => {
    expect(countdownTone(61)).toBe('neutral');
    expect(countdownTone(60)).toBe('warn');
    expect(countdownTone(11)).toBe('warn');
    expect(countdownTone(10)).toBe('critical');
    expect(countdownTone(0)).toBe('critical');
    expect(countdownTone(-3)).toBe('critical');
  });

  it('fmtClock und battleTauS', () => {
    expect(fmtClock(272)).toBe('4:32');
    expect(fmtClock(-5)).toBe('0:00');
    expect(battleTauS({ startMs: 1_000_000, durationS: 301, endMs: null }, 1_000_000 + 100_000)).toBe(201);
    expect(battleTauS({ startMs: null, durationS: 301, endMs: 2_000_000 }, 1_999_000)).toBe(1);
    expect(battleTauS({ startMs: null, durationS: 301, endMs: null }, 0)).toBe(0);
  });
});
