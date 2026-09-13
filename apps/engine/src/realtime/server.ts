// HTTP der Engine: nur das, was die Web-App braucht. WebSocket (ws.ts) auf demselben Server und
// /api/battles/:id für den Erstzustand der Battle-Seite (Web rendert damit serverseitig), /api/battles/:id/history für den
// Chart-Backfill, /health für den Railway-Healthcheck. Keine eigene Oberfläche.
import { createServer, type ServerResponse } from "node:http";
import { env } from "@cbm/domain/env";
import { toWire } from "@cbm/domain/program/signed-tick";
import type { MarketService } from "../market/service.ts";
import * as metrics from "../oracle/metrics.ts";
import { oracleSample } from "../oracle/health.ts";
import { startRealtime } from "./ws.ts";

export const PORT = env.PORT ?? env.ENGINE_PORT;

function json(res: ServerResponse, obj: unknown, code = 200) {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" });
  res.end(JSON.stringify(obj, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
}

export function startServer(service: MarketService, keeper?: { stats(): string }) {
  const server = createServer((req, res) => {
    const parts = new URL(req.url || "/", "http://x").pathname.split("/").filter(Boolean);
    if (parts[0] === "health") {
      const snap = metrics.snapshot() as { endpoints: Record<string, unknown> };
      return json(res, { ok: true, battles: service.summaries().length, markets: service.markets().filter((m) => m.status === "open" || m.status === "suspended").length, rpc: keeper?.stats() ?? null, oracle: oracleSample(snap.endpoints as Parameters<typeof oracleSample>[0]) });
    }
    // Signierter Tick für buy_with_tick/sell_with_tick (PLAN.md §13); 409 = gerade nicht handelbar, 404 = kein Markt
    if (parts[0] === "api" && parts[1] === "markets" && parts[2] && parts[3] === "tick") {
      const r = service.signedTick(parts[2]);
      return r.ok ? json(res, toWire(r.signed)) : json(res, { error: r.reason }, r.reason === "unknown_market" ? 404 : 409);
    }
    if (parts[0] === "api" && parts[1] === "battles" && parts[2] && parts[3] === "history") {
      const h = service.history(parts[2]);
      return h ? json(res, h) : json(res, { error: "not found" }, 404);
    }
    if (parts[0] === "api" && parts[1] === "battles" && parts[2] && !parts[3]) {
      const b = service.battle(parts[2]);
      return b ? json(res, b) : json(res, { error: "not found" }, 404);
    }
    json(res, { error: "not found" }, 404);
  });
  const stopRealtime = startRealtime(server, service);
  server.listen(PORT, () => console.log(`engine: ws://localhost:${PORT}  history: http://localhost:${PORT}/api/battles/:id/history`));
  return () => {
    stopRealtime();
    server.close();
  };
}
