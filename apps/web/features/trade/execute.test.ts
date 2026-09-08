import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSessionKey } from '../../lib/session-key.ts';
import { quoteBelowMin, runTx, withSession, type OwnerSigner } from './execute.ts';

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};

const ADDR = '7xF3cYz1sQ9bqA1d2e3f4g5h6i7j8k9lMnOpQrStUvW';
const buy = { kind: 'buy' as const, address: ADDR, battleId: '1', side: 'A' as const, amountE6: '1000000' };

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

// ---- Pull-Oracle (PLAN.md §13): abgelaufener Tick wird genau einmal frisch geholt
describe('runTx bei TickExpired', () => {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const signer: OwnerSigner = { headers: async () => ({}), signOwner: async (_a, tx) => tx };
  afterEach(() => vi.unstubAllGlobals());

  it('wiederholt Build + Send einmal, wenn die Chain TickExpired meldet', async () => {
    const calls: string[] = [];
    let sends = 0;
    vi.stubGlobal('fetch', async (url: string) => {
      calls.push(url);
      if (url === '/api/tx/build') return json({ transaction: 'AA==', lastValidBlockHeight: 1, signer: 'owner', quote: { outE6: '100', feeE6: '1' } });
      sends += 1;
      return sends === 1 ? json({ error: 'Simulation failed: Error Code: TickExpired. Error Number: 6031' }, 400) : json({ signature: 'sig-2' });
    });
    const res = await runTx({ ...buy, minOutE6: '90' }, undefined, signer);
    expect(res.signature).toBe('sig-2');
    expect(calls).toEqual(['/api/tx/build', '/api/tx/execute', '/api/tx/build', '/api/tx/execute']);
  });

  it('nach dem zweiten TickExpired kommt der erklärte Fehler, kein dritter Versuch', async () => {
    let builds = 0;
    vi.stubGlobal('fetch', async (url: string) => {
      if (url === '/api/tx/build') {
        builds += 1;
        return json({ transaction: 'AA==', lastValidBlockHeight: 1, signer: 'owner' });
      }
      return json({ error: 'Error Code: TickExpired.' }, 400);
    });
    await expect(runTx(buy, undefined, signer)).rejects.toThrow(/tick expired/i);
    expect(builds).toBe(2);
  });

  it('andere Fehler werden nicht wiederholt', async () => {
    let builds = 0;
    vi.stubGlobal('fetch', async (url: string) => {
      if (url === '/api/tx/build') {
        builds += 1;
        return json({ transaction: 'AA==', lastValidBlockHeight: 1, signer: 'owner' });
      }
      return json({ error: 'Error Code: SharesBelowMinimum.' }, 400);
    });
    await expect(runTx(buy, undefined, signer)).rejects.toThrow(/past your tolerance/);
    expect(builds).toBe(1);
  });
});
