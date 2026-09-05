'use client';
// Der schwere Teil des Privy-Dienstes (lib/privy-service.ts): ein zweiter, winziger
// React-Root mit PrivyProvider + Brücke. Wird nur per dynamischem Import geladen.
// Privys Modal rendert selbst per Portal in <body>; die Hauptseite bleibt unberührt
// (kein Remount, kein Flackern). Übernommen aus Solana-Stock-Comparison.
import { useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { useConnectWallet, useIdentityToken, useLogin, useModalStatus, usePrivy } from '@privy-io/react-auth';
import { useSignTransaction, useWallets, type ConnectedStandardSolanaWallet } from '@privy-io/react-auth/solana';
import { PrivyProviders } from '../app/privy-providers.tsx';
import { useEnsureSolanaWallet } from '../features/account/ensure-solana-wallet.ts';
import type { PrivyRootApi, SignInResult, SignTransactionInput } from './privy-service.ts';

interface Bridge {
  login(): void;
  authenticated: boolean;
  /** Solana-Wallet vorhanden (oder Anlegen endgültig gescheitert) — erst dann ist ein Login „fertig“. */
  walletReady: boolean;
  identityToken: string | null;
  /** signiert base64 → base64; wirft mit Klartext, wenn das Wallet nicht verbunden ist */
  sign(input: SignTransactionInput): Promise<string>;
}

// Phantom bindet die Seitenverbindung je Tab an das zuerst verbundene Konto;
// jeder weitere connect() liefert es erneut, bis disconnect() gerufen wird
// (Messung 03.09.2026: kein accountChanged beim Wechsel, nur Reload half).
// Privy trennt beim Schließen des Modals nicht. Endet ein Wallet-Login ohne
// Erfolg, trennen wir deshalb die externen Wallets — der nächste Klick
// verbindet dann das in Phantom aktive Konto.
let externalWallets: ConnectedStandardSolanaWallet[] = [];
const disconnectExternalWallets = () => {
  const external = externalWallets.filter((w) => w.standardWallet.name !== 'Privy');
  externalWallets = [];
  void Promise.allSettled(external.map((w) => w.disconnect()));
};

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};

let mounted = false;
let bridge: Bridge | null = null;
const readyGate = deferred<void>();
let pendingSignIn: { resolve: (r: SignInResult) => void } | null = null;

// Wird Privy nie „ready“ (Netz blockiert, App-ID falsch), darf kein Aufrufer
// ewig hängen — der Button fällt dann auf den Weg über /account zurück.
const READY_TIMEOUT_MS = 15_000;
// OAuth-Abschluss = Code-Tausch über Privys Server; danach ist Schluss mit Warten.
const COMPLETE_TIMEOUT_MS = 30_000;
// Privy schließt das Modal teils einen Tick BEVOR der Login als abgeschlossen
// gemeldet wird (Wallet-Signatur, OAuth-„Verifying“). Ein Schließen zählt deshalb
// erst nach einer Schonfrist als Abbruch — und nie, wenn inzwischen eingeloggt.
const CLOSE_GRACE_MS = 1_500;

const toBytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const toBase64 = (bytes: Uint8Array) => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};

const withTimeout = <T,>(promise: Promise<T>, ms: number, what: string): Promise<T> =>
  Promise.race([
    promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${what} within ${ms / 1000} s`)), ms)),
  ]);

const whenReady = (): Promise<void> => withTimeout(readyGate.promise, READY_TIMEOUT_MS, 'Privy did not become ready');

const settle = (result: SignInResult) => {
  const pending = pendingSignIn;
  pendingSignIn = null;
  if (pending && result === 'cancelled') disconnectExternalWallets();
  pending?.resolve(result);
};

function BridgeComponent() {
  const { ready, authenticated } = usePrivy();
  const { isOpen } = useModalStatus();
  const { wallets } = useWallets();
  const { signTransaction } = useSignTransaction();
  const { connectWallet } = useConnectWallet();
  const { identityToken } = useIdentityToken();
  const { login } = useLogin({
    onComplete: () => settle('signed-in'),
    onError: () => settle('cancelled'),
  });
  const { wallet, error: walletError } = useEnsureSolanaWallet();
  const walletReady = wallet !== null || walletError !== null;

  useEffect(() => {
    externalWallets = wallets;
  }, [wallets]);

  useEffect(() => {
    bridge = {
      login: () => login(),
      authenticated,
      walletReady,
      identityToken,
      sign: async ({ address, transaction }) => {
        if (!authenticated) throw new Error('Not signed in');
        const wallet = wallets.find((w) => w.address === address);
        if (!wallet) {
          // Externe Wallets werden nicht still auto-verbunden (privy-providers.tsx) — Dialog öffnen.
          connectWallet({ suggestedAddress: address });
          throw new Error('Connect the wallet in the dialog, then try again');
        }
        const { signedTransaction } = await signTransaction({
          transaction: toBytes(transaction),
          wallet,
          chain: 'solana:devnet',
        });
        return toBase64(signedTransaction);
      },
    };
    if (ready) readyGate.resolve();
    // Eingeloggt (OAuth-Rücksprung, Wallet, E-Mail) UND Solana-Wallet da ⇒ Erfolg melden. Erst dann
    // darf die Seite neu laden: Privy legt das Wallet NACH dem Login an (ensure-solana-wallet.ts).
    if (authenticated && walletReady) settle('signed-in');
  }, [login, ready, authenticated, walletReady, identityToken, wallets, signTransaction, connectWallet]);

  // Modal ohne Login geschlossen (onError feuert nicht bei jedem Schließen).
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !isOpen) {
      const t = setTimeout(() => {
        if (!bridge?.authenticated) settle('cancelled');
      }, CLOSE_GRACE_MS);
      wasOpen.current = isOpen;
      return () => clearTimeout(t);
    }
    wasOpen.current = isOpen;
    return undefined;
  }, [isOpen]);

  return null;
}

/** Root einmal mounten (idempotent) und die Dienst-API darauf zurückgeben. */
export const mountPrivyRoot = (): PrivyRootApi => {
  if (!mounted) {
    mounted = true;
    const container = document.createElement('div');
    container.id = 'privy-root';
    document.body.appendChild(container);
    createRoot(container).render(
      <PrivyProviders>
        <BridgeComponent />
      </PrivyProviders>,
    );
  }
  const waitForResult = () => {
    const wait = deferred<SignInResult>();
    pendingSignIn = wait;
    return wait.promise;
  };
  return {
    signIn: async () => {
      await whenReady();
      if (!bridge) throw new Error('Privy root not ready');
      const result = waitForResult();
      bridge.login();
      return result;
    },
    completeSignIn: async () => {
      await whenReady();
      if (!bridge) throw new Error('Privy root not ready');
      if (bridge.authenticated && bridge.walletReady) return 'signed-in';
      // Kein login(): Privy hat den Code aus der URL beim Mounten selbst aufgegriffen.
      try {
        return await withTimeout(waitForResult(), COMPLETE_TIMEOUT_MS, 'OAuth sign-in did not complete');
      } finally {
        pendingSignIn = null;
      }
    },
    refreshSession: async () => {
      await whenReady();
      return bridge?.authenticated ?? false;
    },
    signTransaction: async (input) => {
      await whenReady();
      if (!bridge) throw new Error('Privy root not ready');
      return bridge.sign(input);
    },
    identityToken: async () => {
      await whenReady();
      return bridge?.identityToken ?? null;
    },
  };
};
