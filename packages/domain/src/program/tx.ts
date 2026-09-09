// Transaktionen serverseitig bauen (Web-Route /api/tx/build). Rein bis auf den Blockhash-Abruf.
// Jede Funktion liefert eine unsignierte web3.js-v1-Transaction mit gesetztem feePayer.
import {
  createApproveInstruction,
  createAssociatedTokenAccountIdempotentInstruction,
  createRevokeInstruction,
  getAssociatedTokenAddressSync,
} from '@solana/spl-token';
import { LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, type Connection } from '@solana/web3.js';
import {
  buyWithTickIx,
  claimCreatorIx,
  claimIx,
  claimLpFeesIx,
  configPda,
  createSessionIx,
  depositLpIx,
  revokeSessionIx,
  sellWithTickIx,
  sessionPda,
  withdrawLpIx,
  marketPda,
  type BattleProgram,
} from './client.ts';
import { fetchPosition } from './reader.ts';
import { signedTickIx, type SignedTick } from './signed-tick.ts';

export const SESSION_SOL_TOPUP = 0.02 * LAMPORTS_PER_SOL; // Tx-Gebühren + Rent für Positionen des Session-Keys

export interface BuildContext {
  connection: Connection;
  program: BattleProgram;
  usdcMint: PublicKey;
}

export interface Built {
  transaction: string; // base64, unsigniert
  lastValidBlockHeight: number;
}

const finish = async (ctx: BuildContext, tx: Transaction, feePayer: PublicKey): Promise<Built> => {
  const { blockhash, lastValidBlockHeight } = await ctx.connection.getLatestBlockhash('confirmed');
  tx.recentBlockhash = blockhash;
  tx.feePayer = feePayer;
  return { transaction: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64'), lastValidBlockHeight };
};

export const treasuryAta = (usdcMint: PublicKey) => getAssociatedTokenAddressSync(usdcMint, configPda(), true);
export const ownerAta = (usdcMint: PublicKey, owner: PublicKey) => getAssociatedTokenAddressSync(usdcMint, owner, true);

export interface TradeInput {
  owner: PublicKey;
  /** Session-Key, wenn per Session gehandelt wird; dann ist er Fee-Payer und Signer. */
  sessionKey: PublicKey | null;
  battleId: bigint;
  side: 1 | 2;
}

const tradeAccounts = (ctx: BuildContext, i: TradeInput) => ({
  authority: i.sessionKey ?? i.owner,
  owner: i.owner,
  session: i.sessionKey ? sessionPda(i.owner, i.sessionKey) : null,
  ownerUsdc: ownerAta(ctx.usdcMint, i.owner),
  treasuryUsdc: treasuryAta(ctx.usdcMint),
});

/** Kauf mit signiertem Tick (PLAN.md §13): Ed25519-Instruction, dann buy_with_tick. */
export const buildBuyWithTick = async (ctx: BuildContext, i: TradeInput, gross: bigint, minSharesOut: bigint, signed: SignedTick): Promise<Built> => {
  const ix = await buyWithTickIx(ctx.program, i.battleId, tradeAccounts(ctx, i), i.side, gross, minSharesOut, signed.tick);
  return finish(ctx, new Transaction().add(signedTickIx(signed), ix), i.sessionKey ?? i.owner);
};

export const buildSellWithTick = async (ctx: BuildContext, i: TradeInput, shares: bigint, minAmountOut: bigint, signed: SignedTick): Promise<Built> => {
  const ix = await sellWithTickIx(ctx.program, i.battleId, tradeAccounts(ctx, i), i.side, shares, minAmountOut, signed.tick);
  return finish(ctx, new Transaction().add(signedTickIx(signed), ix), i.sessionKey ?? i.owner);
};

/** Session anlegen + tUSDC-Delegation an die Session-PDA + SOL für den Session-Key. Der Owner signiert. */
export const buildCreateSession = async (ctx: BuildContext, owner: PublicKey, sessionKey: PublicKey, expiresTs: number, maxSpend: bigint) => {
  const ata = ownerAta(ctx.usdcMint, owner);
  const tx = new Transaction().add(
    createAssociatedTokenAccountIdempotentInstruction(owner, ata, owner, ctx.usdcMint),
    await createSessionIx(ctx.program, owner, sessionKey, expiresTs, maxSpend),
    createApproveInstruction(ata, sessionPda(owner, sessionKey), owner, maxSpend),
    SystemProgram.transfer({ fromPubkey: owner, toPubkey: sessionKey, lamports: SESSION_SOL_TOPUP }),
  );
  return finish(ctx, tx, owner);
};

/** Session schließen; das restliche SOL des Session-Keys (Rent-Rückläufe, Rest des Top-ups) geht an den Owner. Der Client
 *  signiert zusätzlich mit dem Session-Key (execute.ts), sonst bleibt das SOL in einem toten Key liegen. */
export const buildRevokeSession = async (ctx: BuildContext, owner: PublicKey, sessionKey: PublicKey) => {
  const tx = new Transaction().add(await revokeSessionIx(ctx.program, owner, sessionKey), createRevokeInstruction(ownerAta(ctx.usdcMint, owner), owner));
  const lamports = await ctx.connection.getBalance(sessionKey, 'confirmed');
  if (lamports > 0) tx.add(SystemProgram.transfer({ fromPubkey: sessionKey, toPubkey: owner, lamports }));
  return finish(ctx, tx, owner);
};

export const buildClaim = async (ctx: BuildContext, owner: PublicKey, battleId: bigint) => {
  const ata = ownerAta(ctx.usdcMint, owner);
  const position = await fetchPosition(ctx.program, marketPda(battleId), owner);
  if (!position) throw new Error('No position on-chain (already paid out?)');
  const tx = new Transaction().add(
    createAssociatedTokenAccountIdempotentInstruction(owner, ata, owner, ctx.usdcMint),
    await claimIx(ctx.program, battleId, owner, owner, ata, new PublicKey(position.rentPayer)),
  );
  return finish(ctx, tx, owner);
};

export const buildDepositLp = async (ctx: BuildContext, owner: PublicKey, amount: bigint, minSharesOut: bigint) => {
  const ata = ownerAta(ctx.usdcMint, owner);
  const tx = new Transaction().add(await depositLpIx(ctx.program, owner, ata, amount, minSharesOut));
  return finish(ctx, tx, owner);
};

export const buildWithdrawLp = async (ctx: BuildContext, owner: PublicKey, shares: bigint, minAmountOut: bigint) => {
  const ata = ownerAta(ctx.usdcMint, owner);
  const tx = new Transaction().add(
    createAssociatedTokenAccountIdempotentInstruction(owner, ata, owner, ctx.usdcMint),
    await withdrawLpIx(ctx.program, owner, ata, shares, minAmountOut),
  );
  return finish(ctx, tx, owner);
};

export const buildClaimLpFees = async (ctx: BuildContext, owner: PublicKey) => {
  const ata = ownerAta(ctx.usdcMint, owner);
  const tx = new Transaction().add(
    createAssociatedTokenAccountIdempotentInstruction(owner, ata, owner, ctx.usdcMint),
    await claimLpFeesIx(ctx.program, owner, ata),
  );
  return finish(ctx, tx, owner);
};

/** Creator holt sein Guthaben ab (PLAN §14); der Owner signiert (Privy), ATA wird bei Bedarf angelegt. */
export const buildClaimCreator = async (ctx: BuildContext, owner: PublicKey, tiktokUserId: bigint): Promise<Built> => {
  const ata = ownerAta(ctx.usdcMint, owner);
  const ix = await claimCreatorIx(ctx.program, owner, tiktokUserId, ata);
  return finish(ctx, new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(owner, ata, owner, ctx.usdcMint), ix), owner);
};
