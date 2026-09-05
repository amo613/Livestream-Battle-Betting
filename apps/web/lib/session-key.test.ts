import { describe, expect, it } from 'vitest';
import { clearSessionKey, createSessionKey, loadSessionKey, SESSION_TTL_S, storageKey } from './session-key.ts';

const memStorage = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    size: () => m.size,
  };
};

const ADDR = '7xF3aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa9kQ';

describe('session-key', () => {
  it('anlegen, laden (gleicher Pubkey), Ablauf nach TTL', () => {
    const s = memStorage();
    const { keypair, expiresTs } = createSessionKey(ADDR, 1000, s);
    expect(expiresTs).toBe(1000 + SESSION_TTL_S);
    expect(s.getItem(storageKey(ADDR))).toContain('"expiresTs"');
    const loaded = loadSessionKey(ADDR, 2000, s);
    expect(loaded?.keypair.publicKey.toBase58()).toBe(keypair.publicKey.toBase58());
    expect(loaded?.expiresTs).toBe(expiresTs);
    // abgelaufen ⇒ null und aus dem Storage entfernt
    expect(loadSessionKey(ADDR, expiresTs, s)).toBeNull();
    expect(s.size()).toBe(0);
  });

  it('kaputter Eintrag wird verworfen; clear entfernt', () => {
    const s = memStorage();
    s.setItem(storageKey(ADDR), '{nope');
    expect(loadSessionKey(ADDR, 0, s)).toBeNull();
    expect(s.size()).toBe(0);
    createSessionKey(ADDR, 0, s);
    clearSessionKey(ADDR, s);
    expect(loadSessionKey(ADDR, 0, s)).toBeNull();
  });

  it('Schlüssel je Adresse getrennt', () => {
    const s = memStorage();
    createSessionKey(ADDR, 0, s);
    expect(loadSessionKey('other', 0, s)).toBeNull();
  });
});
