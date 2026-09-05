// Transaktions-Serialisierung (Server baut, Nutzer/Session-Key signiert, Server sendet).
// Rein — kein RPC hier. Übernommen aus Solana-Stock-Comparison.
import { Transaction } from '@solana/web3.js';

/** Unsigniert als base64 — genau das Format, das der Client an Privy übergibt (Uint8Array). */
export const serializeUnsigned = (tx: Transaction): string =>
  tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64');

export const deserialize = (base64: string): Transaction => Transaction.from(Buffer.from(base64, 'base64'));
