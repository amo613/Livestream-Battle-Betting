'use client';
// Privy legt das embedded Solana-Wallet erst NACH `onComplete`/`authenticated` an: das Modal
// wechselt mit Verzögerung auf einen eigenen „Wallet wird erstellt“-Screen (SDK 3.40,
// OAuthStatusScreen). Wer davor neu lädt, bleibt ohne Wallet, und für bereits eingeloggte
// Nutzer legt Privy nie nachträglich eines an (Befund 04.09.2026: Nutzer im Dashboard ohne
// Wallet). Dieser Hook liefert das Solana-Wallet des Nutzers und legt es selbst an, wenn
// keins da ist und Privys Modal gerade nicht offen ist (im offenen Modal macht Privy es).
import { useEffect, useRef, useState } from 'react';
import { useModalStatus, usePrivy } from '@privy-io/react-auth';
import { useCreateWallet } from '@privy-io/react-auth/solana';
import { solanaWallets, type SolanaWalletInfo } from './wallets.ts';

// Schonfrist, damit ein gerade öffnendes Privy-Modal (OAuth-Rücksprung) das Anlegen
// übernimmt, statt dass beide gleichzeitig anlegen (Privy loggt bei seinem Fehlschlag aus).
const GRACE_MS = 1_500;

export interface SolanaWalletState {
  wallet: SolanaWalletInfo | null;
  creating: boolean;
  /** Anlegen endgültig gescheitert (nur relevant, solange kein Wallet da ist). */
  error: string | null;
}

/** Selbst anlegen? Nur eingeloggt, ohne Solana-Wallet, bei geschlossenem Modal und nur einmal. */
export const shouldCreateSolanaWallet = (s: { ready: boolean; authenticated: boolean; hasWallet: boolean; modalOpen: boolean; attempted: boolean }): boolean =>
  s.ready && s.authenticated && !s.hasWallet && !s.modalOpen && !s.attempted;

export function useEnsureSolanaWallet(): SolanaWalletState {
  const { ready, authenticated, user } = usePrivy();
  const { isOpen } = useModalStatus();
  const { createWallet } = useCreateWallet();
  const attempted = useRef(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wallet = solanaWallets(user)[0] ?? null;
  const address = wallet?.address ?? null;

  useEffect(() => {
    if (!shouldCreateSolanaWallet({ ready, authenticated, hasWallet: address !== null, modalOpen: isOpen, attempted: attempted.current })) return;
    const t = setTimeout(() => {
      attempted.current = true;
      setCreating(true);
      createWallet()
        .catch((err: unknown) => {
          console.error('[privy] Solana-Wallet konnte nicht angelegt werden:', err);
          setError(err instanceof Error && err.message ? err.message : 'Wallet could not be created');
        })
        .finally(() => setCreating(false));
    }, GRACE_MS);
    return () => clearTimeout(t);
  }, [ready, authenticated, address, isOpen, createWallet]);

  return { wallet, creating, error: wallet ? null : error };
}
