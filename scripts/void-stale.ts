// Alle on-chain offenen/pausierten Märkte voiden (Refund) und Claims cranken. Für Aufräumen nach
// Engine-Abstürzen oder -Neustarts, wenn kein Tracker die Battles mehr kennt. Engine vorher stoppen.
//   npx tsx scripts/void-stale.ts
import { Connection, PublicKey } from '@solana/web3.js';
import { env, solanaDevnetRpcUrl } from '../packages/domain/src/env.ts';
import { VOID_REASON_CODE, createBattleProgram, fromE6 } from '../packages/domain/src/program/client.ts';
import { createKeeperOps } from '../packages/domain/src/program/keeper-ops.ts';
import { fetchOpenMarkets, fetchVault } from '../packages/domain/src/program/reader.ts';
import { loadPayer } from '../packages/domain/src/solana/payer.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const main = async () => {
  const payer = loadPayer();
  const connection = new Connection(solanaDevnetRpcUrl(), 'confirmed');
  const program = createBattleProgram(connection, payer);
  const ops = createKeeperOps(connection, program, payer, new PublicKey(env.TEST_USDC_MINT!));
  const open = await fetchOpenMarkets(connection, program);
  console.log(`${open.length} offene Märkte on-chain`);
  let done = 0;
  for (const m of open) {
    for (let attempt = 1; attempt <= 4; attempt++) {
      try {
        await ops.voidMarket(m.battleId, VOID_REASON_CODE.unreachable);
        await ops.crankClaims(m.battleId);
        done++;
        console.log(`  void ${m.battleId} (${done}/${open.length})`);
        break;
      } catch (e: any) {
        console.warn(`  ${m.battleId} Versuch ${attempt}: ${String(e?.message || e).split('\n')[0].slice(0, 80)}`);
        await sleep(2_000 * attempt);
      }
    }
    await sleep(500);
  }
  const v = (await fetchVault(program))!;
  console.log(`vault owned ${fromE6(v.ownedLiquidity)} · locked ${fromE6(v.totalLocked)} · offen danach: ${(await fetchOpenMarkets(connection, program)).length}`);
};

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
