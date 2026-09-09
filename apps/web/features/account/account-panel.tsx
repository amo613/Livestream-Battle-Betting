'use client';
// /account: Identität, Wallets, Faucet, Trading-Session (Session-Key), Abmelden.
// Session-Gate: Nach einem echten Login lädt die Seite hart neu, damit der Server das
// Session-Cookie sieht. Signaturen laufen hier über die Hooks des Seiten-Providers
// (kein zweiter Privy-Root), deshalb bekommt runTx einen OwnerSigner.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useIdentityToken, useLogin, usePrivy } from '@privy-io/react-auth';
import { useExportWallet, useSignTransaction, useWallets } from '@privy-io/react-auth/solana';
import type { FaucetResponse } from '../../lib/api-types.ts';
import { solscanAccount } from '../../lib/cluster.ts';
import { clearSessionKey, createSessionKey, loadSessionKey, SESSION_TTL_S } from '../../lib/session-key.ts';
import { CreatorClaim } from './creator-claim.tsx';
import { runTx, type ExecuteStep, type OwnerSigner } from '../trade/execute.ts';
import { useEnsureSolanaWallet } from './ensure-solana-wallet.ts';
import { embeddedSolanaWallet, loginIdentity, shortAddress, solanaWallets, walletClientLabel } from './wallets.ts';
import styles from './account.module.css';

const Row = ({ label, children, center }: { label: string; children: ReactNode; center?: boolean }) => (
  <div className={`${styles.row} ${center ? styles.rowCenter : ''}`}>
    <div className={`label ${styles.rowLabel}`}>{label}</div>
    <div className={styles.rowBody}>{children}</div>
  </div>
);

const errorText = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);
const toBytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const toBase64 = (bytes: Uint8Array) => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};

export function AccountPanel({ session, autoLogin, next }: { session: boolean; autoLogin: boolean; next: string | null }) {
  const { ready, authenticated, user, logout } = usePrivy();
  const [redirecting, setRedirecting] = useState(false);
  const [loggedIn, setLoggedIn] = useState(false);
  const { login } = useLogin({
    onComplete: ({ wasAlreadyAuthenticated }) => {
      if (!wasAlreadyAuthenticated) setLoggedIn(true);
    },
  });
  const { exportWallet } = useExportWallet();
  const { identityToken } = useIdentityToken();
  const { wallets: connected } = useWallets();
  const { signTransaction } = useSignTransaction();
  const { wallet: ensured, creating, error: walletError } = useEnsureSolanaWallet();

  const wallets = solanaWallets(user);
  const embedded = embeddedSolanaWallet(wallets);
  const primary = embedded ?? wallets[0] ?? null;

  // Erst neu laden, wenn das Solana-Wallet da ist: Privy legt es NACH onComplete an (ensure-solana-wallet.ts).
  const ensuredAddress = ensured?.address ?? null;
  useEffect(() => {
    if (!loggedIn || (ensuredAddress === null && walletError === null)) return;
    setRedirecting(true);
    window.location.assign(next ?? '/account');
  }, [loggedIn, ensuredAddress, walletError, next]);

  const opened = useRef(false);
  useEffect(() => {
    if (autoLogin && ready && !authenticated && !opened.current) {
      opened.current = true;
      login();
    }
  }, [autoLogin, ready, authenticated, login]);

  const signer = useCallback<() => OwnerSigner>(
    () => ({
      headers: async () => ({ 'content-type': 'application/json', ...(identityToken ? { 'privy-id-token': identityToken } : {}) }),
      signOwner: async (address, transaction) => {
        const wallet = connected.find((w) => w.address === address);
        if (!wallet) throw new Error('Wallet not connected — connect it in the Privy dialog');
        const { signedTransaction } = await signTransaction({ transaction: toBytes(transaction), wallet, chain: 'solana:devnet' });
        return toBase64(signedTransaction);
      },
    }),
    [identityToken, connected, signTransaction],
  );

  if (!ready || redirecting) {
    return <p className="meta">{redirecting ? 'Signed in — loading your account …' : 'Loading account …'}</p>;
  }

  if (!authenticated || !user) {
    return (
      <div className="empty">
        <div className="display">Signed out</div>
        <div className="meta">Email, Google or a Solana wallet. Without a wallet we create one for you.</div>
        <button type="button" className="btn btn-accent" onClick={() => login()}>
          Sign in
        </button>
        {session && <div className="meta">Session cookie present, but Privy reports no login — please sign in again.</div>}
      </div>
    );
  }

  const identity = loginIdentity(user);

  return (
    <div className="panel">
      <Row label="Signed in as">
        <div className={`num ${styles.primary}`}>{identity?.who ?? '–'}</div>
        <div className={styles.sub}>via {identity?.via ?? '–'}</div>
      </Row>
      <Row label="Wallet">
        {wallets.length === 0 ? (
          <span className={walletError ? 'neg' : 'muted'}>{walletError ? `Wallet could not be created: ${walletError}` : creating ? 'Creating your Solana wallet …' : 'No Solana wallet linked.'}</span>
        ) : (
          <div className="stack" style={{ gap: 12 }}>
            {wallets.map((w) => (
              <div key={w.address}>
                <div className={styles.walletLine}>
                  <span className={`num ${styles.address}`}>{w.address}</span>
                  <span className="chip chip-tag">{walletClientLabel(w.client)}</span>
                </div>
                <div className={styles.links}>
                  <a href={solscanAccount(w.address)} target="_blank" rel="noreferrer">
                    Solscan ↗
                  </a>
                  {w.embedded && (
                    <button type="button" className={styles.linkBtn} onClick={() => exportWallet({ address: w.address })}>
                      Export private key
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Row>
      <Row label="Faucet" center>
        <Faucet identityToken={identityToken} />
      </Row>
      <Row label="Trading session">{primary ? <SessionPanel address={primary.address} signer={signer()} /> : <span className="muted">Link a wallet first.</span>}</Row>
      <Row label="Creator profile">{primary ? <CreatorClaim headers={signer().headers} /> : <span className="muted">Link a wallet first.</span>}</Row>
      <div className={styles.signOut}>
        <button type="button" className={`btn btn-ghost btn-danger ${styles.signOutBtn}`} onClick={() => logout().then(() => window.location.assign('/'))}>
          Sign out
        </button>
      </div>
    </div>
  );
}

function Faucet({ identityToken }: { identityToken: string | null }) {
  const [state, setState] = useState<{ kind: 'idle' } | { kind: 'busy' } | { kind: 'ok'; grants: number } | { kind: 'error'; message: string }>({ kind: 'idle' });
  const click = async () => {
    setState({ kind: 'busy' });
    try {
      const res = await fetch('/api/faucet', { method: 'POST', headers: identityToken ? { 'privy-id-token': identityToken } : {} });
      const json = (await res.json().catch(() => ({}))) as Partial<FaucetResponse> & { error?: string };
      if (!res.ok) throw new Error(json.error ?? `Faucet answered ${res.status}`);
      setState({ kind: 'ok', grants: json.grants ?? 1 });
    } catch (err) {
      setState({ kind: 'error', message: errorText(err, 'Faucet unreachable') });
    }
  };
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className={styles.faucetRow}>
        <button type="button" className="btn btn-accent" style={{ height: 48, padding: '0 22px' }} onClick={click} disabled={state.kind === 'busy' || !identityToken}>
          {state.kind === 'busy' ? 'Sending …' : '1,000 tUSDC + 0.25 SOL'}
        </button>
        <span className={styles.sub}>3× per 6 hours</span>
      </div>
      <div style={{ fontSize: 12, minHeight: 16 }} aria-live="polite">
        {state.kind === 'ok' && <span className="accent">Credited ({state.grants}/3 in this window).</span>}
        {state.kind === 'error' && <span className="neg">{state.message}</span>}
      </div>
    </div>
  );
}

const fmtUntil = (ts: number) => new Date(ts * 1000).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

function SessionPanel({ address, signer }: { address: string; signer: OwnerSigner }) {
  const [current, setCurrent] = useState<{ pubkey: string; expiresTs: number } | null>(null);
  const [phase, setPhase] = useState<{ step: 'idle' } | { step: ExecuteStep } | { step: 'error'; message: string }>({ step: 'idle' });
  useEffect(() => {
    const s = loadSessionKey(address);
    setCurrent(s ? { pubkey: s.keypair.publicKey.toBase58(), expiresTs: s.expiresTs } : null);
  }, [address]);
  const busy = phase.step === 'building' || phase.step === 'signing' || phase.step === 'sending';

  const create = async () => {
    // Keypair im Speicher erzeugen; erst nach Bestätigung persistieren, sonst bleibt Müll liegen.
    const nowS = Math.floor(Date.now() / 1000);
    const { keypair, expiresTs } = createSessionKey(address, nowS);
    try {
      await runTx(
        { kind: 'create_session', address, sessionPubkey: keypair.publicKey.toBase58(), expiresTs, maxSpendE6: (1_000n * 1_000_000n).toString() },
        (step) => setPhase({ step }),
        signer,
      );
      setCurrent({ pubkey: keypair.publicKey.toBase58(), expiresTs });
    } catch (err) {
      clearSessionKey(address);
      setPhase({ step: 'error', message: errorText(err, 'Failed') });
    }
  };

  const revoke = async () => {
    if (!current) return;
    try {
      await runTx({ kind: 'revoke_session', address, sessionPubkey: current.pubkey }, (step) => setPhase({ step }), signer);
    } catch (err) {
      setPhase({ step: 'error', message: errorText(err, 'Failed') });
    } finally {
      clearSessionKey(address); // lokal immer weg — ohne Key kann der Browser nichts mehr signieren
      setCurrent(null);
    }
  };

  return (
    <div className="stack" style={{ gap: 8 }}>
      {current ? (
        <>
          <div className={styles.sessionLine}>
            <span className={styles.breathe} aria-hidden />
            <span className={styles.sessionText}>Trading without popups — active until {fmtUntil(current.expiresTs)}</span>
          </div>
          <div className={styles.sub}>
            Session key {shortAddress(current.pubkey)} · cap 1,000 tUSDC · pays the network fees
          </div>
        </>
      ) : (
        <span className="muted">Trading without popups: off. Sign once with your main wallet, then trade locally for {SESSION_TTL_S / 3600} h.</span>
      )}
      <div className="row">
        {current ? (
          <button type="button" className="btn btn-danger" onClick={revoke} disabled={busy}>
            {busy ? 'Working …' : 'End session'}
          </button>
        ) : (
          <button type="button" className="btn btn-accent" onClick={create} disabled={busy}>
            {busy ? (phase.step === 'signing' ? 'Signing …' : 'Working …') : 'Allow trading for 24 h'}
          </button>
        )}
      </div>
      <div style={{ fontSize: 12, minHeight: 16 }} aria-live="polite">
        {phase.step === 'error' && <span className="neg">{phase.message}</span>}
      </div>
    </div>
  );
}
