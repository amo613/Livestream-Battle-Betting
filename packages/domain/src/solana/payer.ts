// Devnet-Hot-Key aus der Env (base58 oder JSON-Array). Nur Engine und Scripts, nie im Web-Client.
import { Keypair } from '@solana/web3.js';
import bs58 from 'bs58';
import { env } from '../env.ts';

export const parseSecretKey = (raw: string): Uint8Array => {
  const trimmed = raw.trim();
  if (trimmed.startsWith('[')) {
    const arr = JSON.parse(trimmed) as unknown;
    if (!Array.isArray(arr) || arr.some((n) => typeof n !== 'number')) throw new Error('SOLANA_PAYER_SECRET_KEY: JSON-Array erwartet');
    return Uint8Array.from(arr as number[]);
  }
  return bs58.decode(trimmed);
};

export const loadPayer = (): Keypair => {
  if (!env.SOLANA_PAYER_SECRET_KEY) throw new Error('SOLANA_PAYER_SECRET_KEY fehlt');
  const kp = Keypair.fromSecretKey(parseSecretKey(env.SOLANA_PAYER_SECRET_KEY));
  if (env.SOLANA_PAYER_PUBKEY && kp.publicKey.toBase58() !== env.SOLANA_PAYER_PUBKEY) throw new Error('SOLANA_PAYER_PUBKEY passt nicht zum Secret-Key');
  return kp;
};
