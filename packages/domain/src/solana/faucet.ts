// Devnet-Faucet (PLAN.md §5): 1.000 tUSDC + 0,25 SOL je Klick, 3 Klicks je 6 h und Nutzer.
// Regel rein und getestet; das Senden macht der Aufrufer mit `grant`.
import { createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, type Connection } from '@solana/web3.js';
import { sendAndConfirmByPolling } from './confirm.ts';

export const FAUCET_USDC_E6 = 1_000n * 1_000_000n;
export const FAUCET_SOL = 0.25;
export const FAUCET_MAX_PER_WINDOW = 3;
export const FAUCET_WINDOW_MS = 6 * 3_600_000;

export type FaucetDecision = { ok: true } | { ok: false; reason: string; retryAt: number };

/** Entscheidung aus den Zeitstempeln der bisherigen Grants dieses Nutzers. */
export const decideFaucet = (grantTimes: number[], now: number): FaucetDecision => {
  const since = now - FAUCET_WINDOW_MS;
  const inWindow = grantTimes.filter((t) => t >= since).sort((a, b) => a - b);
  if (inWindow.length >= FAUCET_MAX_PER_WINDOW) {
    return { ok: false, reason: `Limit reached: ${FAUCET_MAX_PER_WINDOW}× per 6 hours`, retryAt: inWindow[0]! + FAUCET_WINDOW_MS };
  }
  return { ok: true };
};

/** Mintet tUSDC auf die ATA des Empfängers und überweist SOL. Eine Transaktion, Payer zahlt alles. */
export const grantFaucet = async (connection: Connection, payer: Keypair, usdcMint: PublicKey, to: PublicKey): Promise<string> => {
  const ata = getAssociatedTokenAddressSync(usdcMint, to, true);
  const tx = new Transaction().add(
    createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, ata, to, usdcMint),
    createMintToInstruction(usdcMint, ata, payer.publicKey, FAUCET_USDC_E6),
    SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: to, lamports: Math.round(FAUCET_SOL * LAMPORTS_PER_SOL) }),
  );
  return sendAndConfirmByPolling(connection, tx, [payer]);
};
