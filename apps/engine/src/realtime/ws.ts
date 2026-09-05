// WebSocket-Fan-out (Pfad /ws): Snapshot beim Verbinden, danach battle/market/removed pro Ereignis.
// Keine Logik: serialisieren und pushen. bigint wird als String gesendet.
import type { Server } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import type { WsMessage } from "@cbm/domain/types";
import type { MarketService } from "../market/service.ts";

const PING_MS = 15_000;

export const serialize = (msg: WsMessage): string => JSON.stringify(msg, (_k, v) => (typeof v === "bigint" ? v.toString() : v));

export function startRealtime(server: Server, service: MarketService) {
  // Pfad egal: NEXT_PUBLIC_WS_URL zeigt auf ws://host:3210 (Root) oder /ws
  const wss = new WebSocketServer({ server });
  const alive = new WeakSet<WebSocket>();

  wss.on("connection", (ws) => {
    alive.add(ws);
    ws.on("pong", () => alive.add(ws));
    ws.send(serialize({ type: "snapshot", t: Date.now(), battles: service.summaries(), markets: service.markets() }));
  });

  const broadcast = (msg: WsMessage) => {
    if (!wss.clients.size) return;
    const s = serialize(msg);
    for (const c of wss.clients) if (c.readyState === c.OPEN) c.send(s);
  };
  service.events.on("battle", (battle) => broadcast({ type: "battle", t: Date.now(), battle }));
  service.events.on("market", (market) => broadcast({ type: "market", t: Date.now(), market }));
  service.events.on("removed", (battleId) => broadcast({ type: "removed", t: Date.now(), battleId }));

  const ping = setInterval(() => {
    for (const c of wss.clients) {
      if (!alive.has(c)) {
        c.terminate();
        continue;
      }
      alive.delete(c);
      c.ping();
    }
  }, PING_MS);

  return () => {
    clearInterval(ping);
    for (const c of wss.clients) c.close(1001, "shutdown");
    wss.close();
  };
}
