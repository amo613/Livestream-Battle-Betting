// Engine-Prozess: Oracle (Scanner/Tracker, eigenes Polling) → Market-Service → Keeper/DB → HTTP + WS.
import { startScanner, REGIONS, PAGES, MAX_TRACKED } from "./oracle/scanner.ts";
import { stopAll, POLL_MS } from "./oracle/tracker.ts";
import * as metrics from "./oracle/metrics.ts";
import { logEvent } from "./oracle/log.ts";
import { dbAdapter } from "./adapters/db.ts";
import { NoopKeeper } from "./keeper/noop.ts";
import { SolanaKeeper } from "./keeper/solana.ts";
import { startMarketService } from "./market/service.ts";
import { startServer, PORT } from "./realtime/server.ts";
import { startOps } from "./ops/index.ts";
import { MARKET_L0_E6 } from "@cbm/domain/program/constants";
import { signTick } from "@cbm/domain/program/signed-tick";
import { loadPayer } from "@cbm/domain/solana/payer";
import { Keypair } from "@solana/web3.js";

/** Ticks und Events wachsen um ≈260k Zeilen und 40 MB am Tag. Leser nach dem Battle: die Kalibrierung (braucht Battles, nicht Tage;
 *  7 Tage ≈ 40k Battles) und die Gewinn-Karte (hat ihre Kurve seit 14.09.2026 am Markt gespeichert). Also 7 Tage (PLAN §8). */
const RETENTION_MS = 7 * 86_400_000;

const L0 = process.env.MARKET_L0_E6 ? BigInt(process.env.MARKET_L0_E6) : MARKET_L0_E6;

logEvent("engine_start", { regions: REGIONS.length, pages: PAGES, maxTracked: MAX_TRACKED, pollMs: POLL_MS, port: PORT, l0: L0.toString() });

// KEEPER=noop erzwingt den Log-Keeper (z. B. lokale Oracle-Läufe ohne Chain).
const keeper = process.env.KEEPER === "noop" || !process.env.SOLANA_PAYER_SECRET_KEY || !process.env.TEST_USDC_MINT ? new NoopKeeper() : new SolanaKeeper();
// Tick-Signer = Keeper-Key (config.keeper_authority); ohne Chain-Keys ein Wegwerf-Key, damit lokale Oracle-Läufe laufen.
const tickSigner = keeper instanceof SolanaKeeper ? loadPayer() : Keypair.generate();
const service = startMarketService({ keeper, db: dbAdapter, l0: L0, signTick: (t) => signTick(t, tickSigner.secretKey) });
const stopServer = startServer(service, keeper);
const stopOps = startOps(service, keeper);
const stopScanner = startScanner();
const prune = () => void dbAdapter.prune(Date.now() - RETENTION_MS);
prune();
const pruneTimer = setInterval(prune, 86_400_000);

async function shutdown(sig: string) {
  console.log("\nshutdown", sig);
  stopScanner();
  stopAll();
  service.stop();
  // Laufende Auflösungen zu Ende bringen (Railway gibt ~10 s): sonst voidet der nächste Prozess Märkte mit bekanntem Gewinner
  await keeper.drain(9_000);
  stopServer();
  stopOps();
  clearInterval(pruneTimer);
  logEvent("engine_stop", { signal: sig, metrics: metrics.snapshot() });
  await dbAdapter.close().catch(() => {});
  setTimeout(() => process.exit(0), 200);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
