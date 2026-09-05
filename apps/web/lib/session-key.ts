// Session-Keypair im Browser (PLAN.md §5/§6): signiert buy/sell lokal ohne Popup.
// ponytail: Klartext in localStorage reicht auf Devnet (Spielgeld, Ausgabendeckel in der
// Session-PDA). Upgrade-Pfad vor Mainnet: WebCrypto-verschlüsselt mit nicht-extrahierbarem
// Key in IndexedDB, oder Passkey-gebundene Session.
import { Keypair } from '@solana/web3.js';

export const SESSION_TTL_S = 24 * 3600;
export const SESSION_SOL_TOPUP = 0.01; // SOL, die die Haupt-Wallet dem Session-Key beim Anlegen gibt (Fee-Payer)

export interface StoredSession {
  secretKey: string; // base64, 64 Bytes
  expiresTs: number; // unix seconds
}

export const storageKey = (address: string) => `cbm.session.${address}`;

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const store = (s?: StorageLike): StorageLike | null => s ?? (typeof localStorage === 'undefined' ? null : localStorage);

const toB64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Neues Keypair anlegen und speichern; ersetzt ein vorhandenes. */
export const createSessionKey = (address: string, nowS = Math.floor(Date.now() / 1000), s?: StorageLike): { keypair: Keypair; expiresTs: number } => {
  const keypair = Keypair.generate();
  const expiresTs = nowS + SESSION_TTL_S;
  store(s)?.setItem(storageKey(address), JSON.stringify({ secretKey: toB64(keypair.secretKey), expiresTs } satisfies StoredSession));
  return { keypair, expiresTs };
};

/** Gültiges Keypair oder null (fehlt, kaputt, abgelaufen — abgelaufene werden entfernt). */
export const loadSessionKey = (address: string, nowS = Math.floor(Date.now() / 1000), s?: StorageLike): { keypair: Keypair; expiresTs: number } | null => {
  const st = store(s);
  const raw = st?.getItem(storageKey(address));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoredSession;
    if (typeof parsed.expiresTs !== 'number' || parsed.expiresTs <= nowS) {
      st?.removeItem(storageKey(address));
      return null;
    }
    return { keypair: Keypair.fromSecretKey(fromB64(parsed.secretKey)), expiresTs: parsed.expiresTs };
  } catch {
    st?.removeItem(storageKey(address));
    return null;
  }
};

export const clearSessionKey = (address: string, s?: StorageLike): void => {
  store(s)?.removeItem(storageKey(address));
};
