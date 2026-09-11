// Reine Regeln des Keepers, ohne Chain: wann ist ein Markt für Sweep oder Nachlauf fällig, wie hoch ist der Deckel,
// wie werden RPC-Aufrufe gezählt. Getestet in rules.test.ts; SolanaKeeper ruft sie nur auf.
import { isBattleOver } from "@cbm/domain/rules/market";
import { CREATOR_EXPIRY_S, MARKET_STATUS } from "@cbm/domain/program/constants";

/** Verwaist heißt: on-chain offen, diesem Prozess unbekannt UND das Battle ist laut Chain-Zeit seit STALE_GRACE_MS vorbei. */
export const STALE_GRACE_MS = 2 * 60_000;
/** Nachlauf: Claims erst cranken, wenn der Markt seit CRANK_GRACE_MS abgeschlossen ist (der Sofort-Crank läuft davor). */
export const CRANK_GRACE_MS = 60_000;
/** Ein Markt, dessen Crank so oft scheiterte, wird nicht mehr versucht (z. B. Wallet ohne tUSDC-Konto). */
export const CRANK_MAX_FAILURES = 3;

export interface MarketClock {
  battleId: bigint;
  status: number;
  startMs: number;
  durationS: number;
  /** Unix-Sekunden der Auflösung/des Voids; 0 solange offen (end_ms taugt nicht: beim Void bleibt es 0) */
  finalizedTs: number;
}

export const isOpenStatus = (status: number): boolean => status === MARKET_STATUS.OPEN || status === MARKET_STATUS.SUSPENDED;
export const isFinalStatus = (status: number): boolean => status === MARKET_STATUS.RESOLVED || status === MARKET_STATUS.VOID;

/** Sweep: offener Markt, nicht von diesem Prozess geführt, Battle seit der Toleranz vorbei. */
export const isStaleOpen = (m: MarketClock, owned: boolean, now: number): boolean =>
  isOpenStatus(m.status) && !owned && isBattleOver(m.startMs, m.durationS, now, STALE_GRACE_MS);

/** Nachlauf: abgeschlossener Markt mit Restpositionen, Abschluss liegt mindestens CRANK_GRACE_MS zurück, nicht aufgegeben. */
export const isDueForCrank = (m: MarketClock, failures: number, now: number): boolean =>
  isFinalStatus(m.status) && m.finalizedTs > 0 && m.finalizedTs * 1000 + CRANK_GRACE_MS <= now && failures < CRANK_MAX_FAILURES;

/** Sweep-Plan: was gevoidet wird und wie viele fremde Märkte noch laufen (zählen gegen den Deckel). */
export const planSweep = <M extends MarketClock>(open: M[], owned: ReadonlySet<string>, now: number): { stale: M[]; foreignOpen: number } => {
  const foreign = open.filter((m) => !owned.has(m.battleId.toString()));
  const stale = foreign.filter((m) => isStaleOpen(m, false, now));
  return { stale, foreignOpen: foreign.length - stale.length };
};

/** Nachlauf-Plan: fällige Märkte, je Aufruf als Versuch gezählt (fällig heißt: der letzte Crank hat Positionen übrig gelassen). */
export const planCrank = <M extends MarketClock>(markets: M[], failures: Map<string, number>, now: number): M[] => {
  const due = markets.filter((m) => isDueForCrank(m, failures.get(m.battleId.toString()) ?? 0, now));
  for (const m of due) failures.set(m.battleId.toString(), (failures.get(m.battleId.toString()) ?? 0) + 1);
  return due;
};

export { isRateLimited } from "@cbm/domain/solana/rpc";

/**
 * Ein Send über die Keys der Reihe nach: der erste Key, der nicht drosselt, gewinnt. Nur 429 führt zum nächsten Key
 * (mit `onRateLimited` für Zähler und Pause); jeder andere Fehler geht sofort nach oben, denn eine Wiederholung auf
 * einem anderen Key würde eine gelandete Transaktion doppelt senden. Drosseln alle Keys, fliegt der letzte 429.
 */
export const acrossLanes = async <L, T>(lanes: L[], job: (lane: L) => Promise<T>, rateLimited: (e: unknown) => boolean, onRateLimited?: (lane: L) => void): Promise<T> => {
  let last: unknown;
  for (const lane of lanes) {
    try {
      return await job(lane);
    } catch (e) {
      if (!rateLimited(e)) throw e;
      onRateLimited?.(lane);
      last = e;
    }
  }
  throw last;
};

/** Verfall (PLAN §15.1): Guthaben > 0 und letzte Gutschrift mindestens CREATOR_EXPIRY_S zurück; nie gutgeschrieben (0) verfällt nicht. */
export const expiredCreators = <C extends { tiktokUserId: bigint; lastAccrualTs: number }>(creators: C[], balances: Map<bigint, bigint>, nowS: number): C[] =>
  creators.filter((c) => (balances.get(c.tiktokUserId) ?? 0n) > 0n && c.lastAccrualTs > 0 && nowS - c.lastAccrualTs >= CREATOR_EXPIRY_S);

/** Deckel: eigene offene Märkte plus fremde offene (anderer Prozess, Redeploy-Überlappung), beide zählen. */
export const capReached = (owned: number, foreign: number, max: number): boolean => owned + foreign >= max;

// ---- RPC-Zähler pro Key und Methode (Nachweis, wer das Kontingent verbraucht; Befund 06.09.2026: 1.629 stille 429 in 46 min)

export interface RpcCounter {
  calls: number;
  status429: number;
  errors: number;
}
export type RpcStats = Record<string, Record<string, RpcCounter>>;

/** JSON-RPC-Methode aus dem Request-Body (auch Batches: erste Methode). */
export const rpcMethodOf = (body: unknown): string => {
  try {
    const j = typeof body === "string" ? JSON.parse(body) : body;
    const first = Array.isArray(j) ? j[0] : j;
    return typeof first?.method === "string" ? first.method : "unknown";
  } catch {
    return "unknown";
  }
};

export const countRpc = (stats: RpcStats, key: string, method: string, outcome: "ok" | "429" | "error"): void => {
  const byMethod = (stats[key] ??= {});
  const c = (byMethod[method] ??= { calls: 0, status429: 0, errors: 0 });
  c.calls++;
  if (outcome === "429") c.status429++;
  if (outcome === "error") c.errors++;
};

/** Kompakte Textform für /health und den Bot: je Key die Methoden nach Aufrufen sortiert. */
export const rpcStatsText = (stats: RpcStats): string =>
  Object.entries(stats)
    .map(([key, methods]) => {
      const rows = Object.entries(methods)
        .sort((a, b) => b[1].calls - a[1].calls)
        .map(([m, c]) => `  ${m}: ${c.calls}${c.status429 ? ` (429: ${c.status429})` : ""}${c.errors ? ` (err: ${c.errors})` : ""}`);
      const total = Object.values(methods).reduce((s, c) => s + c.calls, 0);
      const r429 = Object.values(methods).reduce((s, c) => s + c.status429, 0);
      return [`${key}: ${total} calls, ${r429} × 429`, ...rows].join("\n");
    })
    .join("\n") || "no RPC calls yet";
