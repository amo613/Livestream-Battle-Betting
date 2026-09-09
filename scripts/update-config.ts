// Gebührenparameter im Config-Account setzen (PLAN §14): 1,2 % Basis, 2 % Rampe, 25 % Creator, 16,67 % Treasury.
// Admin = Payer. Idempotent. Aufruf: npx tsx scripts/update-config.ts [--dry]
import { Connection, Transaction } from '@solana/web3.js';
import { solanaDevnetTxRpcUrl } from '../packages/domain/src/env.ts';
import { CONFIG_PARAMS, configPda, createBattleProgram, updateConfigIx } from '../packages/domain/src/program/client.ts';
import { fetchConfig } from '../packages/domain/src/program/reader.ts';
import { sendAndConfirmByPolling } from '../packages/domain/src/solana/confirm.ts';
import { loadPayer } from '../packages/domain/src/solana/payer.ts';

const dry = process.argv.includes('--dry');
const connection = new Connection(solanaDevnetTxRpcUrl(), 'confirmed');
const payer = loadPayer();
const program = createBattleProgram(connection, payer);
const before = await fetchConfig(program);
console.log('config', configPda().toBase58(), 'vorher:', JSON.stringify(before, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
if (dry) process.exit(0);
const ix = await updateConfigIx(program, payer.publicKey, {
  feeBaseBps: CONFIG_PARAMS.feeBaseBps,
  feeRampBps: CONFIG_PARAMS.feeRampBps,
  protocolFeeShareBps: CONFIG_PARAMS.protocolFeeShareBps,
  creatorFeeShareBps: CONFIG_PARAMS.creatorFeeShareBps,
});
const sig = await sendAndConfirmByPolling(connection, new Transaction().add(ix), [payer]);
console.log('update_config', sig);
console.log('nachher:', JSON.stringify(await fetchConfig(program), (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
