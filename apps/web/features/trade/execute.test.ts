import { describe, expect, it } from 'vitest';
import { createSessionKey } from '../../lib/session-key.ts';
import { quoteBelowMin, withSession } from './execute.ts';

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};

const ADDR = '7xF3cYz1sQ9bqA1d2e3f4g5h6i7j8k9lMnOpQrStUvW';
const buy = { kind: 'buy' as const, address: ADDR, battleId: '1', side: 'A' as const, amountE6: '1000000', tickId: '3' };

describe('withSession', () => {
  it('trägt bei buy/sell den Session-Key ein, wenn einer gespeichert ist', () => {
    const s = memory();
    const { keypair } = createSessionKey(ADDR, 1_000, s);
    expect(withSession(buy, 1_000, s).sessionPubkey).toBe(keypair.publicKey.toBase58());
    expect(withSession({ ...buy, kind: 'sell' }, 1_000, s).sessionPubkey).toBe(keypair.publicKey.toBase58());
  });
  it('lässt den Owner-Pfad, wenn keine oder eine abgelaufene Session da ist', () => {
    const s = memory();
    expect(withSession(buy, 1_000, s).sessionPubkey).toBeUndefined();
    createSessionKey(ADDR, 1_000, s);
    expect(withSession(buy, 1_000 + 24 * 3600, s).sessionPubkey).toBeUndefined();
  });
  it('fasst andere Transaktionsarten nicht an (Claim, Session anlegen bleiben Owner)', () => {
    const s = memory();
    createSessionKey(ADDR, 1_000, s);
    expect(withSession({ kind: 'claim', address: ADDR, battleId: '1' }, 1_000, s).sessionPubkey).toBeUndefined();
  });
});

describe('quoteBelowMin', () => {
  it('liefert die Chain-Quote, wenn sie unter der akzeptierten Mindestausgabe liegt', () => {
    expect(quoteBelowMin({ quote: { outE6: '97', feeE6: '1' } }, { minOutE6: '98' })).toBe(97n);
  });
  it('null, wenn die Quote reicht oder nichts zu prüfen ist', () => {
    expect(quoteBelowMin({ quote: { outE6: '98', feeE6: '1' } }, { minOutE6: '98' })).toBeNull();
    expect(quoteBelowMin({}, { minOutE6: '98' })).toBeNull();
    expect(quoteBelowMin({ quote: { outE6: '1', feeE6: '0' } }, {})).toBeNull();
  });
});
