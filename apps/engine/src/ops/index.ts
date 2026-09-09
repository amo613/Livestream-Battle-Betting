// Ops-Bot: Telegram-Alerts und Befehle (/health, /markets, /keeper) für den Betreiber. Nutzer sehen davon nichts.
// Ohne TELEGRAM_BOT_TOKEN ist das Modul aus. TELEGRAM_CHAT_ID begrenzt Alerts und Befehle auf einen Chat; solange sie
// fehlt, loggt die Engine die Chat-ID des ersten /start, damit sie gesetzt werden kann.
import { env } from "@cbm/domain/env";
import { tauS } from "@cbm/domain/rules/market";
import type { MarketService } from "../market/service.ts";
import * as metrics from "../oracle/metrics.ts";
import { oracleSample } from "../oracle/health.ts";
import { scanState } from "../oracle/scanner.ts";
import { emptyAlertState, evaluate, healthText, type AlertKey, type OpsSample } from "./alerts.ts";
import { createTelegram } from "./telegram.ts";

const SAMPLE_MS = 60_000;

export function startOps(service: MarketService, keeper: { stats(): string }): () => void {
  if (!env.TELEGRAM_BOT_TOKEN) return () => {};
  const tg = createTelegram(env.TELEGRAM_BOT_TOKEN);
  const chatId = env.TELEGRAM_CHAT_ID;
  const startedAt = Date.now();
  let state = emptyAlertState();
  let lastSample: OpsSample | null = null;

  const sample = (): OpsSample => {
    const snap = metrics.snapshot() as { counters: Record<string, number>; endpoints: Record<string, { last5min: { count: number; errors: number; p50: number | null; p95: number | null }; lastError: string | null; lastErrorAt: number | null }> };
    const feed = snap.endpoints.feed;
    return {
      t: Date.now(),
      scanRuns: scanState.runs,
      roomsSeen: scanState.roomsSeen,
      rpc429: snap.counters.rpc_429 ?? 0,
      ticksSent: snap.counters.ticks_applied ?? 0,
      openMarkets: service.markets().filter((m) => m.status === "open" || m.status === "suspended").length,
      feedRequests5m: feed?.last5min.count ?? 0,
      feedErrors5m: feed?.last5min.errors ?? 0,
      feedLastError: feed?.lastError ?? null,
      oracle: oracleSample(snap.endpoints),
    };
  };

  const notify = (text: string) => {
    if (!chatId) return;
    void tg.send(chatId, text).catch((e: unknown) => console.warn(`[ops] send: ${e instanceof Error ? e.message : e}`));
  };

  const timer = setInterval(() => {
    lastSample = sample();
    const r = evaluate(state, lastSample);
    state = r.state;
    for (const m of r.messages) notify(m);
  }, SAMPLE_MS);

  const activeAlerts = () => (Object.keys(state.active) as AlertKey[]).filter((k) => state.active[k]);
  const commands: Record<string, () => string> = {
    "/health": () => healthText(lastSample ?? sample(), service.summaries().length, Math.round((Date.now() - startedAt) / 1000), activeAlerts()),
    "/markets": () => {
      const open = service.markets().filter((m) => m.status === "open" || m.status === "suspended");
      if (!open.length) return "No open markets.";
      const battles = new Map(service.summaries().map((b) => [b.battleId, b]));
      const now = Date.now();
      return open
        .map((m) => {
          const b = battles.get(m.battleId);
          const tau = b?.startMs ? tauS(b.startMs, b.durationS, now) : 0;
          return `${b ? `@${b.creatorA.displayId} vs @${b.creatorB.displayId}` : m.battleId} · A ${(m.priceABps / 100).toFixed(0)}c · ${Math.floor(tau / 60)}:${String(tau % 60).padStart(2, "0")} left${m.status === "suspended" ? " · paused" : ""}`;
        })
        .join("\n");
    },
    "/keeper": () => {
      const c = (metrics.snapshot() as { counters: Record<string, number> }).counters;
      const keys = ["keeper_open", "keeper_tick", "keeper_tick_coalesced", "keeper_resolve", "keeper_void", "keeper_void_stale", "keeper_crank_sweep", "keeper_errors", "rpc_429", "keeper_open_capped"];
      return [...keys.map((k) => `${k.replace("keeper_", "")}: ${(c[k] ?? 0).toLocaleString("en-US")}`), "", "RPC per key:", keeper.stats()].join("\n");
    },
  };

  const stopListen = tg.listen(async ({ chatId: from, text }) => {
    const cmd = text.trim().split(/[\s@]/)[0]!.toLowerCase();
    if (cmd === "/start") {
      console.log(`[ops] telegram /start von chat ${from}${chatId ? "" : " — als TELEGRAM_CHAT_ID setzen"}`);
      return chatId && chatId !== from ? "This bot is private." : `Ops bot ready. Chat id ${from}. Commands: /health, /markets, /keeper`;
    }
    if (chatId && from !== chatId) return "This bot is private.";
    const fn = commands[cmd];
    return fn ? fn() : "Commands: /health, /markets, /keeper";
  });

  notify(`Engine started${env.RAILWAY_ENVIRONMENT_NAME ? ` on Railway (${env.RAILWAY_ENVIRONMENT_NAME})` : ""}. Alerts armed.`);
  console.log(`[ops] telegram bot aktiv${chatId ? ` · chat ${chatId}` : " · TELEGRAM_CHAT_ID fehlt, /start senden"}`);
  return () => {
    clearInterval(timer);
    stopListen();
  };
}
