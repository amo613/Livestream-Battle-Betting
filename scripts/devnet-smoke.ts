// Devnet-Smoke gegen das deployte Programm: Markt öffnen → Tick → Kauf (Payer) → Verkauf → Tick →
// Resolve → Claim-Crank. Prüft, dass Keeper-Ops, Tx-Builder und Reader gegen die Chain stimmen.
//   npx tsx scripts/devnet-smoke.ts
import { createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { Connection, PublicKey, Transaction } from '@solana/web3.js';
import { env, solanaDevnetRpcUrl } from '../packages/domain/src/env.ts';
import { MARKET_L0_E6, SIDE, createBattleProgram, fromE6 } from '../packages/domain/src/program/client.ts';
import { createKeeperOps } from '../packages/domain/src/program/keeper-ops.ts';
import { fetchCreator, fetchMarket, fetchPositions, fetchVault } from '../packages/domain/src/program/reader.ts';
import { signTick } from '../packages/domain/src/program/signed-tick.ts';
import { buildBuyWithTick, buildClaimCreator, buildSellWithTick } from '../packages/domain/src/program/tx.ts';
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

  // Pull-Oracle (PLAN.md §13): der Tick reist signiert mit der Trade-Transaktion, der Keeper postet nichts
  t('buy A 50 tUSDC mit signiertem Tick #1 (8000:4000, τ 240, p_model 8000; Owner signiert selbst)');
  const tick1 = signTick({ battleId, tickId: 1n, issuedTs: Math.floor(Date.now() / 1000), tauS: 240, scoreA: 8_000n, scoreB: 4_000n, pModelBps: 8_000 }, payer.secretKey);
  const buyTx = await buildBuyWithTick(ctx, { owner: payer.publicKey, sessionKey: null, battleId, side: SIDE.A }, 50n * 1_000_000n, 0n, tick1);
  const sig1 = await sendAndConfirmByPolling(connection, Transaction.from(Buffer.from(buyTx.transaction, 'base64')), [payer]);
  t(`  ${sig1}`);
  m = (await fetchMarket(program, battleId))!;
  t(`  tick ${m.tickId} · pool ${m.pPoolBps} bps · L ${fromE6(m.l)}`);
  let pos = await fetchPositions(connection, program, { owner: payer.publicKey, market: marketPda(battleId) });
  t(`  shares_a ${fromE6(pos[0]!.sharesA)} · cost ${fromE6(pos[0]!.costBasisA)}`);

  t('sell half mit signiertem Tick #2 (τ 200)');
  const tick2 = signTick({ battleId, tickId: 2n, issuedTs: Math.floor(Date.now() / 1000), tauS: 200, scoreA: 8_500n, scoreB: 4_000n, pModelBps: 8_100 }, payer.secretKey);
  const sellTx = await buildSellWithTick(ctx, { owner: payer.publicKey, sessionKey: null, battleId, side: SIDE.A }, pos[0]!.sharesA / 2n, 0n, tick2);
  await sendAndConfirmByPolling(connection, Transaction.from(Buffer.from(sellTx.transaction, 'base64')), [payer]);
  pos = await fetchPositions(connection, program, { owner: payer.publicKey, market: marketPda(battleId) });
  t(`  shares_a ${fromE6(pos[0]!.sharesA)}`);

  t('post_tick #3 (τ 5 ⇒ suspended; Übergangspfad des Keepers)');
  await ops.postTick(battleId, { scoreA: 9_000n, scoreB: 4_100n, tauS: 5, pModelBps: 9_600, tickId: 3n });
  m = (await fetchMarket(program, battleId))!;
  t(`  status ${m.status}`);

  t('resolve A');
  await ops.resolve(battleId, 1, 9_000n, 4_100n, Date.now());
  m = (await fetchMarket(program, battleId))!;
  t(`  status ${m.status} · winner ${m.winner} · house_pnl ${fromE6(m.housePnl)}`);

  t('crank claims');
  const sigs = await ops.crankClaims(battleId);
  t(`  ${sigs.length} tx`);

  // Creator-Beteiligung (PLAN §14): Anteile gutschreiben, Besitzer setzen, abholen
  t('credit_creators');
  m = (await fetchMarket(program, battleId))!;
  t(`  creator fees A ${fromE6(m.creatorFeesA)} · B ${fromE6(m.creatorFeesB)} (Trades nur auf A ⇒ B = 0)`);
  await ops.creditCreators(battleId, 111n, 222n);
  const creatorA = (await fetchCreator(connection, program, 111n))!;
  t(`  creator 111: accrued ${fromE6(creatorA.accrued)} · available ${fromE6(creatorA.available)} · owner ${creatorA.owner ?? 'none'}`);
  if (creatorA.available !== m.creatorFeesA) throw new Error(`Smoke fehlgeschlagen: creator vault ${creatorA.available} ≠ fees ${m.creatorFeesA}`);
  t('set_creator_owner 111 → payer, dann claim_creator');
  await ops.setCreatorOwner(111n, payer.publicKey);
  const usdcBefore = (await connection.getTokenAccountBalance(payerUsdc)).value.amount;
  const claimTx = await buildClaimCreator(ctx, payer.publicKey, 111n);
  await sendAndConfirmByPolling(connection, Transaction.from(Buffer.from(claimTx.transaction, 'base64')), [payer]);
  const usdcAfter = (await connection.getTokenAccountBalance(payerUsdc)).value.amount;
  const after = (await fetchCreator(connection, program, 111n))!;
  t(`  claimed ${fromE6(BigInt(usdcAfter) - BigInt(usdcBefore))} · creator available now ${fromE6(after.available)} · claimed total ${fromE6(after.claimed)}`);
  if (BigInt(usdcAfter) - BigInt(usdcBefore) !== m.creatorFeesA || after.available !== 0n) throw new Error('Smoke fehlgeschlagen: claim_creator');
  pos = await fetchPositions(connection, program, { market: marketPda(battleId) });
  const v = (await fetchVault(program))!;
  t('close_market');
  const solBefore = await connection.getBalance(payer.publicKey);
  const closed = await ops.closeMarkets([battleId]);
  const solAfter = await connection.getBalance(payer.publicKey);
  t(`  geschlossen ${closed.closed.length} · gescheitert ${closed.failed.length} · Payer ${((solAfter - solBefore) / 1e9).toFixed(6)} SOL (Pfand zurück abzüglich Gebühr)`);
  if (closed.closed.length !== 1 || (await fetchMarket(program, battleId)) !== null) throw new Error('Smoke fehlgeschlagen: close_market');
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
