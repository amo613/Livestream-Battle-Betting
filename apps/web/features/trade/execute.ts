'use client';
// Der eine Transaktionsfluss (PLAN.md §6): Server baut (/api/tx/build) → signiert entweder
// Privy (Owner: Session anlegen, Claim, Vault) oder der Session-Key lokal (Trades, 0 ms,
// kein Popup) → Server sendet + bestätigt per Polling (/api/tx/execute).
import { Transaction } from '@solana/web3.js';
import { privyService } from '../../lib/privy-service.ts';
import { loadSessionKey } from '../../lib/session-key.ts';
import type { TxBuildBody, TxBuildResponse, TxExecuteResponse } from '../../lib/api-types.ts';

export type ExecuteStep = 'building' | 'signing' | 'sending' | 'done';

const readJson = async <T,>(res: Response): Promise<T> => {
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error ?? `Request failed (${res.status})`);
  return json;
};

export const apiHeaders = async (): Promise<Record<string, string>> => {
  const token = await privyService.identityToken().catch(() => null);
  return { 'content-type': 'application/json', ...(token ? { 'privy-id-token': token } : {}) };
};

const toBytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const toBase64 = (bytes: Uint8Array) => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};

/**
 * Trades tragen den lokalen Session-Key ein, damit der Server die Transaktion für ihn baut (Signer
 * „session“, kein Privy-Popup). Ohne Session bleibt es beim Owner-Pfad. Befund 04.09.2026: Das Ticket
 * schickte nie einen sessionPubkey, deshalb fragte Privy trotz aktiver Session bei jedem Trade.
 */
export const withSession = (body: TxBuildBody, nowS?: number, storage?: Parameters<typeof loadSessionKey>[2]): TxBuildBody => {
  if ((body.kind !== 'buy' && body.kind !== 'sell') || body.sessionPubkey) return body;
  const session = loadSessionKey(body.address, nowS, storage);
  return session ? { ...body, sessionPubkey: session.keypair.publicKey.toBase58() } : body;
};

/** Die Chain-Quote liegt unter der akzeptierten Mindestausgabe: nicht signieren, Nutzer bestätigt den neuen Preis. */
export class QuoteChangedError extends Error {
  constructor(readonly outE6: bigint) {
    super('Price moved');
  }
}

/** Chain-Quote unter minOut? Dann die Quote, sonst null. Ohne Quote oder ohne minOut: nichts zu prüfen. */
export const quoteBelowMin = (built: Pick<TxBuildResponse, 'quote'>, body: Pick<TxBuildBody, 'minOutE6'>): bigint | null =>
  built.quote && body.minOutE6 && BigInt(built.quote.outE6) < BigInt(body.minOutE6) ? BigInt(built.quote.outE6) : null;

/** Session-Key signiert lokal (web3.js v1): base64 → base64. */
export const signWithSession = (address: string, transactionB64: string): string => {
  const session = loadSessionKey(address);
  if (!session) throw new Error('No active trading session — allow trading on /account.');
  const tx = Transaction.from(toBytes(transactionB64));
  tx.partialSign(session.keypair);
  return toBase64(tx.serialize({ requireAllSignatures: false }));
};

/** Fehlertexte, die die Oberfläche versteht (Programmfehler kommen später mit der IDL dazu). */
export const explainTxError = (err: unknown): string => {
  const message = err instanceof Error ? err.message : String(err);
  if (/insufficient funds|insufficient lamports/i.test(message)) return 'Not enough SOL for the network fee — use the faucet on /account.';
  if (/Blockhash expired/i.test(message)) return 'The transaction expired before it was confirmed — nothing was executed. Try again.';
  if (/not confirmed/i.test(message)) return 'Confirmation is taking too long — the transaction may still land. Check your position before retrying.';
  if (/TickExpired/.test(message)) return 'The price tick expired before the trade landed. Try again.';
  if (/stale|tick/i.test(message)) return 'The price moved. Confirm the new price.';
  if (/AccountNotInitialized/.test(message)) return 'No position on-chain anymore — most likely already paid out automatically.';
  if (/BattleOver/.test(message)) return 'The battle is over — trading is closed.';
  if (/ExposureCapExceeded/.test(message)) return 'House limit reached for this market — try a smaller size or sell later.';
  if (/PayoutBelowMinimum|SharesBelowMinimum/.test(message)) return 'The price moved past your tolerance — confirm the new quote.';
  // ponytail: Regex auf Fehlertexte; Upgrade-Pfad: Anchor-Error-Codes aus der IDL statt Strings matchen
  return message;
};

/** /account mountet Privy im eigenen Baum und signiert dort per Hook statt über den Dienst-Root. */
export interface OwnerSigner {
  headers: () => Promise<Record<string, string>>;
  signOwner: (address: string, transactionB64: string) => Promise<string>;
}

const serviceSigner: OwnerSigner = {
  headers: apiHeaders,
  signOwner: (address, transaction) => privyService.signTransaction({ address, transaction }),
};

/**
 * Baut, signiert, sendet; liefert Signatur und (bei Trades/Claims) den Chain-Bestand; wirft mit erklärtem Fehlertext.
 * Signierter Tick (PLAN.md §13): ist er beim Landen älter als 5 s (TickExpired), wird genau einmal mit frischem Tick
 * neu gebaut und gesendet. Liegt die neue Quote unter der Toleranz, endet das wie immer im „Price moved“-Dialog.
 */
export const runTx = async (input: TxBuildBody, onStep?: (step: ExecuteStep) => void, signer: OwnerSigner = serviceSigner): Promise<TxExecuteResponse> => {
  try {
    return await runOnce(input, onStep, signer);
  } catch (err) {
    if (!(err instanceof Error) || !/TickExpired/.test(err.message)) throw err;
    try {
      return await runOnce(input, onStep, signer);
    } catch (again) {
      if (again instanceof QuoteChangedError) throw again;
      throw new Error(explainTxError(again));
    }
  }
};

const runOnce = async (input: TxBuildBody, onStep: ((step: ExecuteStep) => void) | undefined, signer: OwnerSigner): Promise<TxExecuteResponse> => {
  try {
    onStep?.('building');
    const body = withSession(input);
    const headers = await signer.headers();
    const built = await readJson<TxBuildResponse>(await fetch('/api/tx/build', { method: 'POST', headers, body: JSON.stringify(body) }));
    const below = quoteBelowMin(built, body);
    if (below !== null) throw new QuoteChangedError(below);
    onStep?.('signing');
    let signedTransaction = built.signer === 'session' ? signWithSession(body.address, built.transaction) : await signer.signOwner(body.address, built.transaction);
    // Session beenden: der Session-Key überweist sein Rest-SOL an den Owner und muss dafür mitsigneren.
    if (body.kind === 'revoke_session' && loadSessionKey(body.address)) signedTransaction = signWithSession(body.address, signedTransaction);
    onStep?.('sending');
    const result = await readJson<TxExecuteResponse>(
      await fetch('/api/tx/execute', {
        method: 'POST',
        headers,
        body: JSON.stringify({ signedTransaction, lastValidBlockHeight: built.lastValidBlockHeight }),
      }),
    );
    onStep?.('done');
    return result;
  } catch (err) {
    if (err instanceof QuoteChangedError) throw err;
    if (err instanceof Error && /TickExpired/.test(err.message)) throw err; // runTx wiederholt einmal
    throw new Error(explainTxError(err));
  }
};
