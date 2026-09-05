// Programm auf Devnet bootstrappen, idempotent: Config (Admin = Keeper = Payer, Treasury = tUSDC-ATA
// der Config-PDA), LP-Vault, erster LP-Deposit des Payers (mintet tUSDC dafür).
//   npx tsx scripts/bootstrap.ts                 anlegen, was fehlt + Status drucken
//   npx tsx scripts/bootstrap.ts --deposit 20000 zusätzlich N tUSDC als LP einzahlen
import { createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { Connection, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, type TransactionInstruction } from '@solana/web3.js';
import { env, solanaDevnetRpcUrl } from '../packages/domain/src/env.ts';
import {
  BATTLE_PROGRAM_ID,
  CONFIG_PARAMS,
  TOKEN_PROGRAM_ID,
  VAULT_PARAMS,
  bn,
  collateralVaultPda,
  configPda,
  createBattleProgram,
  depositLpIx,
  feeVaultPda,
  fromE6,
  liquidityVaultPda,
  lpVaultPda,
} from '../packages/domain/src/program/client.ts';
import { sendAndConfirmByPolling } from '../packages/domain/src/solana/confirm.ts';
import { loadPayer } from '../packages/domain/src/solana/payer.ts';

const main = async () => {
  if (!env.TEST_USDC_MINT) throw new Error('TEST_USDC_MINT fehlt (scripts/create-test-usdc-mint.ts)');
  const depositArg = process.argv.indexOf('--deposit');
  const depositUsd = depositArg > 0 ? Number(process.argv[depositArg + 1]) : 0;
  const usdcMint = new PublicKey(env.TEST_USDC_MINT);
  const payer = loadPayer();
  const connection = new Connection(solanaDevnetRpcUrl(), 'confirmed');
  const program = createBattleProgram(connection, payer);

  const balance = await connection.getBalance(payer.publicKey);
  console.log(`Programm ${BATTLE_PROGRAM_ID.toBase58()} · Payer ${payer.publicKey.toBase58()} · ${balance / LAMPORTS_PER_SOL} SOL`);
  if (!(await connection.getAccountInfo(BATTLE_PROGRAM_ID))?.executable) throw new Error('Programm ist nicht deployt (DEPLOY.md)');

  const send = async (label: string, ixs: TransactionInstruction[]) => {
    const sig = await sendAndConfirmByPolling(connection, new Transaction().add(...ixs), [payer]);
    console.log(`  ${label}: ${sig}`);
  };

  // 1) Treasury = tUSDC-ATA der Config-PDA + Config
  const treasury = getAssociatedTokenAddressSync(usdcMint, configPda(), true);
  const config = await program.account.config.fetchNullable(configPda());
  if (!config) {
    await send('init_config', [
      createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, treasury, configPda(), usdcMint),
      await program.methods
        .initConfig(CONFIG_PARAMS.protocolFeeShareBps, CONFIG_PARAMS.feeBaseBps, CONFIG_PARAMS.feeRampBps, CONFIG_PARAMS.eMaxBps)
        .accountsStrict({ admin: payer.publicKey, config: configPda(), usdcMint, treasuryUsdc: treasury, systemProgram: SystemProgram.programId })
        .instruction(),
    ]);
  } else {
    console.log(`  config vorhanden · admin ${config.admin.toBase58()} · keeper ${config.keeperAuthority.toBase58()}${config.paused ? ' · PAUSED' : ''}`);
  }

  // 2) LP-Vault
  if (!(await program.account.lpVault.fetchNullable(lpVaultPda()))) {
    await send('init_lp_vault', [
      await program.methods
        .initLpVault({
          lockSeconds: VAULT_PARAMS.lockSeconds,
          maxUtilizationOpenBps: VAULT_PARAMS.maxUtilizationOpenBps,
          maxUtilizationWithdrawBps: VAULT_PARAMS.maxUtilizationWithdrawBps,
          minDepositUsd: bn(VAULT_PARAMS.minDepositUsd),
        })
        .accountsStrict({
          admin: payer.publicKey,
          config: configPda(),
          lpVault: lpVaultPda(),
          usdcMint,
          liquidityVault: liquidityVaultPda(),
          collateralVault: collateralVaultPda(),
          feeVault: feeVaultPda(),
          tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .instruction(),
    ]);
  } else {
    console.log('  lp_vault vorhanden');
  }

  // 3) Optional: Payer als LP (tUSDC dafür minten)
  if (depositUsd > 0) {
    const payerUsdc = getAssociatedTokenAddressSync(usdcMint, payer.publicKey);
    const amount = BigInt(Math.round(depositUsd * 1_000_000));
    await send(`deposit_lp ${depositUsd} tUSDC`, [
      createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, payerUsdc, payer.publicKey, usdcMint),
      createMintToInstruction(usdcMint, payerUsdc, payer.publicKey, amount),
      await depositLpIx(program, payer.publicKey, payerUsdc, amount, 0n),
    ]);
  }

  const vault = await program.account.lpVault.fetch(lpVaultPda());
  console.log(
    `\n vault: owned ${fromE6(vault.ownedLiquidityUsd)} tUSDC · shares ${fromE6(vault.totalShares)} · locked ${fromE6(vault.totalLockedUsd)} · fee pool ${fromE6(vault.feePoolUsd)} · house pnl ${fromE6(vault.cumHousePnl)}`,
  );
};

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
