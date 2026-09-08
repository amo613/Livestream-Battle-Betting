// Devnet-Smoke für den Web-Trade-Pfad: create_session (Owner signiert) → buy per Session-Key
// (Browser-Keypair signiert, ist Fee-Payer) → sell per Session-Key → revoke. Exakt die Tx-Builder,
// die /api/tx/build nutzt.
import { createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { Connection, Keypair, PublicKey, Transaction } from '@solana/web3.js';
import { env, solanaDevnetRpcUrl } from '../packages/domain/src/env.ts';
import { MARKET_L0_E6, SIDE, createBattleProgram, fromE6, marketPda } from '../packages/domain/src/program/client.ts';
import { createKeeperOps } from '../packages/domain/src/program/keeper-ops.ts';
import { fetchMarket, fetchPositions, fetchSession } from '../packages/domain/src/program/reader.ts';
import { signTick } from '../packages/domain/src/program/signed-tick.ts';
import { buildBuyWithTick, buildCreateSession, buildRevokeSession, buildSellWithTick } from '../packages/domain/src/program/tx.ts';
import { confirmByPolling, sendAndConfirmByPolling } from '../packages/domain/src/solana/confirm.ts';
import { loadPayer } from '../packages/domain/src/solana/payer.ts';

const main = async () => {
  const usdcMint = new PublicKey(env.TEST_USDC_MINT!);
  const payer = loadPayer();
  const connection = new Connection(solanaDevnetRpcUrl(), 'confirmed');
  const program = createBattleProgram(connection, payer);
  const ops = createKeeperOps(connection, program, payer, usdcMint);
  const ctx = { connection, program, usdcMint };
  const t = (s: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${s}`);

  // "Browser-Nutzer": frisches Keypair mit tUSDC + SOL (wie nach dem Faucet)
  const user = Keypair.generate();
  const userUsdc = getAssociatedTokenAddressSync(usdcMint, user.publicKey);
  await sendAndConfirmByPolling(
    connection,
    new Transaction().add(
      createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, userUsdc, user.publicKey, usdcMint),
      createMintToInstruction(usdcMint, userUsdc, payer.publicKey, 1_000n * 1_000_000n),
      (await import('@solana/web3.js')).SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: user.publicKey, lamports: 0.25e9 }),
    ),
    [payer],
  );
  t(`user ${user.publicKey.toBase58()} hat 1.000 tUSDC + 0,25 SOL`);

  const battleId = BigInt(Date.now());
  await ops.openMarket({ battleId, creatorA: 1n, creatorB: 2n, p0Bps: 5_000, l0: MARKET_L0_E6, durationS: 301, startMs: Date.now(), tauS: 301 });
  t(`market ${battleId} offen`);

  // 1) Session anlegen: der Client generiert das Keypair, der Owner signiert die gebaute Tx
  const sessionKey = Keypair.generate();
  const cs = await buildCreateSession(ctx, user.publicKey, sessionKey.publicKey, Math.floor(Date.now() / 1000) + 24 * 3600, 1_000n * 1_000_000n);
  const csTx = Transaction.from(Buffer.from(cs.transaction, 'base64'));
  csTx.sign(user); // Privy signiert im Browser; hier der Owner-Keypair
  const csSig = await connection.sendRawTransaction(csTx.serialize());
  await confirmByPolling(connection, csSig, cs.lastValidBlockHeight);
  const session = await fetchSession(program, user.publicKey, sessionKey.publicKey);
  t(`session ${JSON.stringify({ ...session, maxSpendUsd: session?.maxSpendUsd.toString(), spentUsd: session?.spentUsd.toString() })}`);

  // 2) Kauf per Session-Key: build → partialSign(sessionKey) → execute (kein Owner nötig)
  const m = (await fetchMarket(program, battleId))!;
  // Pull-Oracle (PLAN.md §13): signierter Tick vom Keeper-Key, wie ihn die Engine liefern würde
  const nextTick = (tauS: number, tickId: bigint) => signTick({ battleId, tickId, issuedTs: Math.floor(Date.now() / 1000), tauS, scoreA: 8_000n, scoreB: 4_000n, pModelBps: 8_000 }, payer.secretKey);
  const b = await buildBuyWithTick(ctx, { owner: user.publicKey, sessionKey: sessionKey.publicKey, battleId, side: SIDE.A }, 50n * 1_000_000n, 0n, nextTick(240, m.tickId + 1n));
  const bTx = Transaction.from(Buffer.from(b.transaction, 'base64'));
  bTx.partialSign(sessionKey);
  const bSig = await connection.sendRawTransaction(bTx.serialize());
  await confirmByPolling(connection, bSig, b.lastValidBlockHeight);
  let pos = await fetchPositions(connection, program, { owner: user.publicKey, market: marketPda(battleId) });
  t(`buy via session: shares_a ${fromE6(pos[0]!.sharesA)} · fee payer war ${bTx.feePayer?.toBase58() === sessionKey.publicKey.toBase58() ? 'Session-Key' : 'FALSCH'}`);

  // 3) Verkauf per Session-Key
  const s = await buildSellWithTick(ctx, { owner: user.publicKey, sessionKey: sessionKey.publicKey, battleId, side: SIDE.A }, pos[0]!.sharesA, 0n, nextTick(230, m.tickId + 2n));
  const sTx = Transaction.from(Buffer.from(s.transaction, 'base64'));
  sTx.partialSign(sessionKey);
  const sSig = await connection.sendRawTransaction(sTx.serialize());
  await confirmByPolling(connection, sSig, s.lastValidBlockHeight);
  pos = await fetchPositions(connection, program, { owner: user.publicKey, market: marketPda(battleId) });
  t(`sell via session: shares_a ${fromE6(pos[0]!.sharesA)}`);

  // 4) Revoke (Owner)
  const r = await buildRevokeSession(ctx, user.publicKey, sessionKey.publicKey);
  const rTx = Transaction.from(Buffer.from(r.transaction, 'base64'));
  rTx.sign(user, sessionKey); // Revoke zieht auch das Rest-SOL vom Session-Key zurück ⇒ beide signieren
  await confirmByPolling(connection, await connection.sendRawTransaction(rTx.serialize()), r.lastValidBlockHeight);
  t(`revoke: session existiert noch? ${(await fetchSession(program, user.publicKey, sessionKey.publicKey)) !== null}`);

  await ops.voidMarket(battleId, 7);
  await ops.crankClaims(battleId);
  t('SESSION SMOKE OK');
};

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
