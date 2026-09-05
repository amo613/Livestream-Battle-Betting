// Privy als Dienst in einem eigenen React-Root (übernommen aus Solana-Stock-Comparison):
// Die Hauptseite importiert Privy nirgends. Erst ein Klick auf „Anmelden“ (oder eine
// Session-Auffrischung) lädt den Root nach — ~660 kB gzip, einmal gecacht. Weil der
// Root kein Vorfahre der Seite ist, remountet nichts; das Modal öffnet über der
// aktuellen Seite. Ein erfolgreicher Login endet mit hartem Reload, damit der Server
// das Session-Cookie sieht.
//
// OAuth (Google) ist ein Voll-Redirect zurück auf die Startseite des Logins: dort ist
// der Root nicht gemountet, der Code in der URL würde liegen bleiben.
// completeSignIn() mountet ihn und wartet nur auf den Abschluss (kein Modal).
//
// Signieren (Session anlegen, Claim, Vault) läuft ebenfalls als Methode auf dem Dienst:
// Server baut die Transaktion, der Root signiert, der Server sendet — die Seite selbst
// kennt keine Privy-Hooks. Trades signiert der Session-Key lokal (features/trade).
export type SignInResult = 'signed-in' | 'cancelled';

export interface SignTransactionInput {
  /** Wallet-Adresse des Nutzers, die signieren soll */
  address: string;
  /** unsignierte Transaktion, base64 (aus /api/tx/build) */
  transaction: string;
}

export interface PrivyRootApi {
  /** Öffnet das Login-Modal; löst auf, wenn der Nutzer angemeldet ist oder abbricht. */
  signIn(): Promise<SignInResult>;
  /** Schließt einen in der URL liegenden OAuth-Rücksprung ab (kein Modal). */
  completeSignIn(): Promise<SignInResult>;
  /** Lässt Privy eine bestehende Session still wiederherstellen (Tokens/Cookies). */
  refreshSession(): Promise<boolean>;
  /** Signiert mit dem angegebenen Wallet auf Devnet; liefert die signierte Transaktion base64. */
  signTransaction(input: SignTransactionInput): Promise<string>;
  /** Aktuelles Identity-Token für API-Aufrufe (Header `privy-id-token`), null ohne Login. */
  identityToken(): Promise<string | null>;
}

export type RootLoader = () => Promise<PrivyRootApi>;

/** Ein Root pro Seite: parallele Aufrufe teilen sich den Ladevorgang; ein Fehlschlag darf erneut versucht werden. */
export const createPrivyService = (load: RootLoader) => {
  let root: Promise<PrivyRootApi> | null = null;
  const api = (): Promise<PrivyRootApi> =>
    (root ??= load().catch((err: unknown) => {
      root = null;
      throw err;
    }));
  return {
    signIn: async (): Promise<SignInResult> => (await api()).signIn(),
    completeSignIn: async (): Promise<SignInResult> => (await api()).completeSignIn(),
    refreshSession: async (): Promise<boolean> => (await api()).refreshSession(),
    signTransaction: async (input: SignTransactionInput): Promise<string> => (await api()).signTransaction(input),
    identityToken: async (): Promise<string | null> => (await api()).identityToken(),
  };
};

export const privyService = createPrivyService(() => import('./privy-root.tsx').then((m) => m.mountPrivyRoot()));
