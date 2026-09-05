// Einmalig: eigenen tUSDC-Mint auf Devnet anlegen. 6 Decimals wie USDC, Mint-Authority = Payer,
// keine Freeze-Authority. Druckt die Mint-Adresse; sie gehört als TEST_USDC_MINT in .env.local.
//   npx tsx scripts/create-test-usdc-mint.ts
import { Connection, LAMPORTS_PER_SOL } from '@solana/web3.js';
import { createMint } from '@solana/spl-token';
import { env, solanaDevnetRpcUrl } from '../packages/domain/src/env.ts';
import { loadPayer } from '../packages/domain/src/solana/payer.ts';

const main = async () => {
  if (env.TEST_USDC_MINT) {
    console.log(`TEST_USDC_MINT ist bereits gesetzt: ${env.TEST_USDC_MINT}, nichts zu tun.`);
    return;
  }
  const payer = loadPayer();
  const connection = new Connection(solanaDevnetRpcUrl(), 'confirmed');
  const balance = await connection.getBalance(payer.publicKey);
  console.log(`Payer ${payer.publicKey.toBase58()} · ${balance / LAMPORTS_PER_SOL} SOL auf Devnet`);
  const mint = await createMint(connection, payer, payer.publicKey, null, 6);
  console.log(`\ntUSDC-Mint angelegt: ${mint.toBase58()}\n\nIn .env.local eintragen:\nTEST_USDC_MINT=${mint.toBase58()}`);
};

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
