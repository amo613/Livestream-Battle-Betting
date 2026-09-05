import { describe, expect, it } from 'vitest';
import { shouldCreateSolanaWallet } from './ensure-solana-wallet.ts';

const base = { ready: true, authenticated: true, hasWallet: false, modalOpen: false, attempted: false };

describe('shouldCreateSolanaWallet', () => {
  it('legt an, wenn eingeloggt, ohne Wallet, Modal zu, noch nicht versucht', () => {
    expect(shouldCreateSolanaWallet(base)).toBe(true);
  });
  it('nicht, solange Privy nicht ready oder niemand eingeloggt ist', () => {
    expect(shouldCreateSolanaWallet({ ...base, ready: false })).toBe(false);
    expect(shouldCreateSolanaWallet({ ...base, authenticated: false })).toBe(false);
  });
  it('nicht, wenn schon ein Wallet da ist', () => {
    expect(shouldCreateSolanaWallet({ ...base, hasWallet: true })).toBe(false);
  });
  it('nicht, solange Privys Modal offen ist (das legt selbst an)', () => {
    expect(shouldCreateSolanaWallet({ ...base, modalOpen: true })).toBe(false);
  });
  it('nur ein Versuch pro Mount', () => {
    expect(shouldCreateSolanaWallet({ ...base, attempted: true })).toBe(false);
  });
});
