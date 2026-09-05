// Feed-Relay: läuft auf einem Gerät mit Wohnanschluss-IP (Mac, Raspberry Pi) hinter einem Cloudflare-Tunnel und
// reicht NUR den TikTok-Feed (Discovery) an die Engine auf Railway durch. Alles andere pollt die Engine selbst.
// Start: npm run relay (Port RELAY_PORT, Schlüssel TIKTOK_RELAY_KEY). Die Engine setzt TIKTOK_FEED_RELAY_URL.
import { createServer } from "node:http";
import { env } from "@cbm/domain/env";
import { TIKTOK_HEADERS, feedUrl } from "./adapters/tiktok.ts";

if (!env.TIKTOK_RELAY_KEY) throw new Error("TIKTOK_RELAY_KEY fehlt");

const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://x");
  if (url.pathname === "/health") return res.writeHead(200).end("ok");
  if (url.pathname !== "/feed") return res.writeHead(404).end();
  if (req.headers["x-relay-key"] !== env.TIKTOK_RELAY_KEY) return res.writeHead(401).end();
  const q = url.searchParams;
  const region = q.get("region") ?? "DE";
  try {
    const r = await fetch(feedUrl(region, Number(q.get("max_time") ?? 0), Number(q.get("channel_id") ?? 86), q.get("req_from") ?? "pc_web_suggested_host"), {
      headers: TIKTOK_HEADERS,
      signal: AbortSignal.timeout(10_000),
    });
    const body = await r.text();
    res.writeHead(r.status, { "content-type": "application/json; charset=utf-8" });
    res.end(body);
    console.log(`[${new Date().toISOString().slice(11, 19)}] feed ${region} → ${r.status} ${body.length} B`);
  } catch (e) {
    res.writeHead(502).end(JSON.stringify({ error: e instanceof Error ? e.message : String(e) }));
  }
});
server.listen(env.RELAY_PORT, () => console.log(`relay: http://localhost:${env.RELAY_PORT}/feed  (Cloudflare-Tunnel davor, Engine: TIKTOK_FEED_RELAY_URL)`));
