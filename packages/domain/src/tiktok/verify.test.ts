import { describe, expect, it } from 'vitest';
import { bioHasCode, isClaimCode, newClaimCode } from './verify.ts';

describe('claim code', () => {
  it('Format: cbm- plus 8 Zeichen ohne l, o, 0, 1; jeder Aufruf ein neuer Code', () => {
    const a = newClaimCode();
    const b = newClaimCode();
    expect(a).toMatch(/^cbm-[abcdefghijkmnpqrstuvwxyz23456789]{8}$/);
    expect(isClaimCode(a)).toBe(true);
    expect(a).not.toBe(b);
    expect(isClaimCode('cbm-abcdefg0')).toBe(false);
    expect(isClaimCode('klout-abcdef')).toBe(false);
    expect(a.length).toBeLessThanOrEqual(80); // TikTok-Bio
  });
  it('Bio-Prüfung: Groß/Klein egal, Code mitten im Text, fehlender oder anderer Code fällt durch', () => {
    expect(bioHasCode('Streamer aus Berlin CBM-ABCD2345 folgt mir', 'cbm-abcd2345')).toBe(true);
    expect(bioHasCode('cbm-abcd2345', 'cbm-abcd2345')).toBe(true);
    expect(bioHasCode('cbm-abcd2346', 'cbm-abcd2345')).toBe(false);
    expect(bioHasCode('', 'cbm-abcd2345')).toBe(false);
    expect(bioHasCode(null, 'cbm-abcd2345')).toBe(false);
  });
});
