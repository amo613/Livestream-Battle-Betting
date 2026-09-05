// Bestätigung per Polling, nie per signatureSubscribe (Devnet-RPCs können teils kein WebSocket).
import type { Connection, Keypair, Transaction } from '@solana/web3.js';
import bs58 from 'bs58';

// 2 s Takt und Blockhöhe nur jede dritte Runde: bei mehreren offenen Bestätigungen frisst das Polling
// sonst den größten Teil des RPC-Budgets (Helius-Devnet, Lehre 04.09.2026).
const POLL_MS = 2_000;
const HEIGHT_EVERY = 3;

export const confirmByPolling = async (connection: Connection, signature: string, lastValidBlockHeight: number, timeoutMs = 60_000): Promise<void> => {
  const started = Date.now();
  for (let i = 0; ; i++) {
    const { value } = await connection.getSignatureStatuses([signature]);
    const status = value[0];
    if (status?.err) throw new Error(`Transaction failed on-chain: ${JSON.stringify(status.err)}`);
    if (status && (status.confirmationStatus === 'confirmed' || status.confirmationStatus === 'finalized')) return;
    if (Date.now() - started > timeoutMs) throw new Error(`Transaction not confirmed within ${timeoutMs / 1000} s`);
    if (i % HEIGHT_EVERY === HEIGHT_EVERY - 1) {
      const height = await connection.getBlockHeight('confirmed');
      if (height > lastValidBlockHeight) throw new Error('Blockhash expired before confirmation');
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
};

/** Signieren (erster Signer zahlt), senden mit Preflight, per Polling bestätigen. */
export const sendAndConfirmByPolling = async (
  connection: Connection,
  tx: Transaction,
  signers: [Keypair, ...Keypair[]],
  opts: { onSigned?: (signature: string) => Promise<void>; skipPreflight?: boolean } = {},
): Promise<string> => {
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('confirmed');
  tx.recentBlockhash = blockhash;
  tx.feePayer = signers[0].publicKey;
  tx.sign(...signers);
  if (!tx.signature) throw new Error('Transaction has no signature after signing');
  const signature = bs58.encode(tx.signature);
  await opts.onSigned?.(signature);
  await connection.sendRawTransaction(tx.serialize(), { skipPreflight: opts.skipPreflight ?? false, maxRetries: 3 });
  await confirmByPolling(connection, signature, lastValidBlockHeight);
  return signature;
};
