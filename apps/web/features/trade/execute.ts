'use client';
// Der eine Transaktionsfluss (PLAN.md §6): Server baut (/api/tx/build) → signiert entweder
// Privy (Owner: Session anlegen, Claim, Vault) oder der Session-Key lokal (Trades, 0 ms,
// kein Popup) → Server sendet + bestätigt per Polling (/api/tx/execute).
import { Transaction } from '@solana/web3.js';
import { privyService } from '../../lib/privy-service.ts';
import { loadSessionKey } from '../../lib/session-key.ts';
import type { TxBuildBody, TxBuildResponse, TxExecuteResponse } from '../../lib/api-types.ts';

export type ExecuteStep = 'building' | 'signing' | 'sending' | 'done';

/** Fehler einer API-Route: `code` ist der Programmfehler-Name aus der IDL (Server, lib/program-error.ts) oder ein Routen-Code. */
export class TxError extends Error {
  constructor(
    message: string,
    readonly code: string | null = null,
  ) {
    super(message);
  }
}

const readJson = async <T,>(res: Response): Promise<T> => {
  const json = (await res.json().catch(() => ({}))) as T & { error?: string; code?: string };
  if (!res.ok) throw new TxError(json.error ?? `Request failed (${res.status})`, json.code ?? null);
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

/** Sätze je Programmfehler-Code (Server liefert Code und IDL-Text, lib/program-error.ts); ohne Eintrag gilt der IDL-Text. */
const SENTENCES: Record<string, string> = {
  NothingToClaim: 'Nothing to claim right now. Your balance is already up to date.',
  Paused: 'Trading is paused by the operator. Try again later.',
  MarketPaused: 'This market is paused. Try again in a moment.',
  MarketClosed: 'This market is closed.',
  BattleOver: 'The battle is over. Trading is closed.',
  ExposureCapExceeded: 'House limit reached for this market. Try a smaller size or sell later.',
  PayoutBelowMinimum: 'The price moved past your tolerance. Confirm the new quote.',
  SharesBelowMinimum: 'The price moved past your tolerance. Confirm the new quote.',
  TickExpired: 'The price tick expired before the trade landed. Try again.',
  StaleTick: 'The price moved. Confirm the new price.',
  AccountNotInitialized: 'No position on-chain anymore. Most likely it was already paid out automatically.',
  TokenInsufficientFunds: 'Not enough tUSDC in your wallet. Use the faucet on /account or deposit first.',
};

/** Text für die Oberfläche: Programmfehler über den Code, der Rest über wenige Nicht-Programm-Muster, sonst die Meldung selbst. */
export const explainTxError = (err: unknown): string => {
  const message = err instanceof Error ? err.message : String(err);
  const code = err instanceof TxError ? err.code : null;
  if (code) return SENTENCES[code] ?? `${message}.`;
  if (/insufficient lamports|debit an account but found no record/i.test(message)) return 'Not enough SOL for the network fee. Use the faucet on /account.';
  if (/Blockhash expired/i.test(message)) return 'The transaction expired before it was confirmed. Nothing was executed, try again.';
  if (/not confirmed/i.test(message)) return 'Confirmation is taking too long. The transaction may still land, check your position before retrying.';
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
    if (!(err instanceof TxError) || err.code !== 'TickExpired') throw err;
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
    if (err instanceof TxError && err.code === 'TickExpired') throw err; // runTx wiederholt einmal
    throw new Error(explainTxError(err));
  }
};
