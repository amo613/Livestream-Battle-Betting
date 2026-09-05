// Devnet-Smoke gegen das deployte Programm: Markt öffnen → Tick → Kauf (Payer) → Verkauf → Tick →
// Resolve → Claim-Crank. Prüft, dass Keeper-Ops, Tx-Builder und Reader gegen die Chain stimmen.
//   npx tsx scripts/devnet-smoke.ts
import { createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { Connection, PublicKey, Transaction } from '@solana/web3.js';
import { env, solanaDevnetRpcUrl } from '../packages/domain/src/env.ts';
import { MARKET_L0_E6, SIDE, createBattleProgram, fromE6 } from '../packages/domain/src/program/client.ts';
import { createKeeperOps } from '../packages/domain/src/program/keeper-ops.ts';
import { fetchMarket, fetchPositions, fetchVault } from '../packages/domain/src/program/reader.ts';
import { buildBuy, buildSell } from '../packages/domain/src/program/tx.ts';
import { sendAndConfirmByPolling } from '../packages/domain/src/solana/confirm.ts';
import { loadPayer } from '../packages/domain/src/solana/payer.ts';
import { marketPda } from '../packages/domain/src/program/client.ts';

const main = async () => {
  if (!env.TEST_USDC_MINT) throw new Error('TEST_USDC_MINT fehlt');
  const usdcMint = new PublicKey(env.TEST_USDC_MINT);
  const payer = loadPayer();
  const connection = new Connection(solanaDevnetRpcUrl(), 'confirmed');
  const program = createBattleProgram(connection, payer);
  const ops = createKeeperOps(connection, program, payer, usdcMint);
  const ctx = { connection, program, usdcMint };
  const battleId = BigInt(Date.now()); // eindeutig je Lauf
  const t = (label: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${label}`);

  // Payer braucht tUSDC zum Handeln
  const payerUsdc = getAssociatedTokenAddressSync(usdcMint, payer.publicKey);
  await sendAndConfirmByPolling(
    connection,
    new Transaction().add(
      createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, payerUsdc, payer.publicKey, usdcMint),
      createMintToInstruction(usdcMint, payerUsdc, payer.publicKey, 500n * 1_000_000n),
    ),
    [payer],
  );

  // Andere Märkte (laufende Engine) dürfen offen sein: geprüft wird, dass DIESER Markt nichts zurücklässt.
  const lockedBefore = (await fetchVault(program))!.totalLocked;
  t(`open_market ${battleId}`);
  await ops.openMarket({ battleId, creatorA: 111n, creatorB: 222n, p0Bps: 5_000, l0: MARKET_L0_E6, durationS: 301, startMs: Date.now(), tauS: 301 });
  let m = (await fetchMarket(program, battleId))!;
  t(`  status ${m.status} · pool ${m.pPoolBps} bps · L ${fromE6(m.l)} · eMax ${fromE6(m.eMax)}`);

  t('post_tick #1 (8000:4000, τ 240, p_model 8000)');
  await ops.postTick(battleId, { scoreA: 8_000n, scoreB: 4_000n, tauS: 240, pModelBps: 8_000, tickId: 1n });
  m = (await fetchMarket(program, battleId))!;
  t(`  pool ${m.pPoolBps} bps · L ${fromE6(m.l)}`);

  t('buy A 50 tUSDC (Owner signiert selbst)');
  const buyTx = await buildBuy(ctx, { owner: payer.publicKey, sessionKey: null, battleId, side: SIDE.A, tickId: m.tickId }, 50n * 1_000_000n, 0n);
  const sig1 = await sendAndConfirmByPolling(connection, Transaction.from(Buffer.from(buyTx.transaction, 'base64')), [payer]);
  t(`  ${sig1}`);
  let pos = await fetchPositions(connection, program, { owner: payer.publicKey, market: marketPda(battleId) });
  t(`  shares_a ${fromE6(pos[0]!.sharesA)} · cost ${fromE6(pos[0]!.costBasis)}`);

  t('sell half');
  const sellTx = await buildSell(ctx, { owner: payer.publicKey, sessionKey: null, battleId, side: SIDE.A, tickId: m.tickId }, pos[0]!.sharesA / 2n, 0n);
  await sendAndConfirmByPolling(connection, Transaction.from(Buffer.from(sellTx.transaction, 'base64')), [payer]);
  pos = await fetchPositions(connection, program, { owner: payer.publicKey, market: marketPda(battleId) });
  t(`  shares_a ${fromE6(pos[0]!.sharesA)}`);

  t('post_tick #2 (τ 5 ⇒ suspended)');
  await ops.postTick(battleId, { scoreA: 9_000n, scoreB: 4_100n, tauS: 5, pModelBps: 9_600, tickId: 2n });
  m = (await fetchMarket(program, battleId))!;
  t(`  status ${m.status}`);

  t('resolve A');
  await ops.resolve(battleId, 1, 9_000n, 4_100n, Date.now());
  m = (await fetchMarket(program, battleId))!;
  t(`  status ${m.status} · winner ${m.winner} · house_pnl ${fromE6(m.housePnl)}`);

  t('crank claims');
  const sigs = await ops.crankClaims(battleId);
  t(`  ${sigs.length} tx`);
  pos = await fetchPositions(connection, program, { market: marketPda(battleId) });
  const v = (await fetchVault(program))!;
  t(`  offene Positionen ${pos.length} · vault owned ${fromE6(v.ownedLiquidity)} · locked ${fromE6(v.totalLocked)} · fee pool ${fromE6(v.feePool)} · house pnl ${fromE6(v.cumHousePnl)}`);
  // Die Engine öffnet und schließt währenddessen eigene Märkte; total_locked ist deshalb nur informativ.
  t(`  locked vorher ${fromE6(lockedBefore)} · nachher ${fromE6(v.totalLocked)} (andere Märkte der Engine eingeschlossen)`);
  if (pos.length !== 0 || m.status !== 2) throw new Error(`Smoke fehlgeschlagen: Positionen ${pos.length}, Marktstatus ${m.status}`);
  t('SMOKE OK');
};

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
