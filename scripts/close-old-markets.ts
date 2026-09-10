// Altlast (PLAN §14.7): alle abgeschlossenen Markt-Konten, die kein Geld mehr halten, schließen und das Rent-Pfand zurückholen.
// Läuft bei laufender Engine (die fasst abgeschlossene Märkte nicht an). RPC: Key 2 (Ausweich-Lane des Keepers, sonst Key 1),
// NICHT der Web-Key 4, damit Nutzer-Transaktionen nicht stundenlang mit dem Script um ein Limit konkurrieren. Keeper = Payer.
//   npx tsx scripts/close-old-markets.ts [--dry] [--limit N]
import { Connection, PublicKey } from '@solana/web3.js';
import { env, solanaDevnetRpcUrl } from '../packages/domain/src/env.ts';
import { isRateLimited } from '../packages/domain/src/solana/rpc.ts';
import { createBattleProgram } from '../packages/domain/src/program/client.ts';
import { MARKET_STATUS } from '../packages/domain/src/program/constants.ts';
import { createKeeperOps } from '../packages/domain/src/program/keeper-ops.ts';
import { fetchMarketsByStatus } from '../packages/domain/src/program/reader.ts';
import { loadPayer } from '../packages/domain/src/solana/payer.ts';

const dry = process.argv.includes('--dry');
const limitArg = process.argv.indexOf('--limit');
const limitRaw = limitArg > 0 ? process.argv[limitArg + 1] : undefined;
const limit = limitRaw === undefined ? Infinity : Number(limitRaw);
if (limitRaw !== undefined && (!Number.isInteger(limit) || limit <= 0)) {
  console.error(`--limit muss eine positive ganze Zahl sein, bekommen: ${limitRaw}`);
  process.exit(2);
}
const connection = new Connection(env.SOLANA_DEVNET_RPC_URL_2 || solanaDevnetRpcUrl(), { commitment: 'confirmed', disableRetryOnRateLimit: false });
const payer = loadPayer();
const program = createBattleProgram(connection, payer);
const ops = createKeeperOps(connection, program, payer, new PublicKey(env.TEST_USDC_MINT!));

const t0 = Date.now();
const finalized = await fetchMarketsByStatus(connection, program, [MARKET_STATUS.RESOLVED, MARKET_STATUS.VOID]);
const closable = finalized.filter((m) => m.sharesOutA === 0n && m.sharesOutB === 0n && m.costBasisTotal === 0n && m.collateralIn === 0n && (m.creatorsCredited || m.creatorFeesA + m.creatorFeesB === 0n));
const blocked = finalized.length - closable.length;
console.log(`abgeschlossene Märkte ${finalized.length} · schließbar ${closable.length} · blockiert (Positionen offen oder Anteile nicht gutgeschrieben) ${blocked} · Pfand ≈ ${(closable.length * 0.00203708).toFixed(2)} SOL`);
if (dry) process.exit(0);
const before = await connection.getBalance(payer.publicKey);
const ids = closable.slice(0, Number.isFinite(limit) ? limit : undefined).map((m) => m.battleId);
let closed = 0;
let failed = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < ids.length; i += 200) {
  let r: Awaited<ReturnType<typeof ops.closeMarkets>>;
  try {
    r = await ops.closeMarkets(ids.slice(i, i + 200));
  } catch (err) {
    if (!isRateLimited(err)) throw err;
    console.warn('  429, 30 s Pause, Tranche wird wiederholt');
    await sleep(30_000);
    i -= 200;
    continue;
  }
  closed += r.closed.length;
  failed += r.failed.length;
  for (const f of r.failed.slice(0, 3)) console.warn(`  nicht geschlossen ${f.battleId}: ${f.error}`);
  console.log(`  ${Math.min(i + 200, ids.length)}/${ids.length} · geschlossen ${closed} · gescheitert ${failed}`);
}
const after = await connection.getBalance(payer.publicKey);
console.log(`fertig in ${Math.round((Date.now() - t0) / 1000)} s · geschlossen ${closed} · gescheitert ${failed} · Payer ${(before / 1e9).toFixed(3)} → ${(after / 1e9).toFixed(3)} SOL (+${((after - before) / 1e9).toFixed(3)})`);
