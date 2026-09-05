// NOTFALLRESERVE, NICHT VERDRAHTET (05.09.2026). Euler-Stream-Adapter (WebSocket-Relay der TikTok-Webcast-Nachrichten).
// Entscheidung: Das eigene unsignierte Polling liefert alles, was die Märkte brauchen; Euler war nur ein
// Mitschnitt daneben (Free-Tier-Limits, 27 MB Rohdaten je 6 min). Sollte TikTok das Polling drosseln, ist dies
// der Ausgangspunkt für eine Ersatzquelle: einkommentieren, den Mitschnitt (appendJsonl) weglassen und die
// Scores/Ende-Signale in den Tracker einspeisen statt nur zu loggen. Braucht EULER_API_KEY in .env.local.
// // Quelle "euler-ws": Managed WebSocket von Euler Stream. Ein Socket pro Host-Handle, max EULER_MAX gleichzeitig.
// import { activeBattles } from "../oracle/tracker.ts";
// import { appendJsonl, logEvent } from "../oracle/store.ts";
// import * as metrics from "../oracle/metrics.ts";
// import type { BattleState, WsSourceState } from "../oracle/types.ts";
//
// export const EULER_MAX = Number(process.env.EULER_MAX || 25);
// const KEY = process.env.EULER_API_KEY || "";
// const NO_RETRY_CODES = new Set([4401, 4404]); // 4429 (Rate-Limit) wird mit Backoff erneut versucht
//
// interface Conn {
//   uniqueId: string;
//   ws: WebSocket | null;
//   state: WsSourceState;
//   retryAt: number;
//   attempts: number;
//   closedByUs: boolean;
// }
//
// export const conns = new Map<string, Conn>();
//
// function newState(): WsSourceState {
//   return {
//     source: "euler-ws",
//     connected: false,
//     connectedAt: null,
//     messages: 0,
//     battleMessages: 0,
//     lastEventType: null,
//     lastEventAt: null,
//     lastBattleEvent: null,
//     battleEndSeenAt: null,
//     lastScores: null,
//     closeCode: null,
//     closeReason: null,
//     reconnects: 0,
//   };
// }
//
// function battleFor(uniqueId: string): BattleState | undefined {
//   return activeBattles().find((b) => b.hostDisplayId === uniqueId);
// }
//
// function extractScores(data: any): Record<string, number> | null {
//   const armies = data?.armies || data?.armiesList;
//   if (!armies) return null;
//   const out: Record<string, number> = {};
//   const entries = Array.isArray(armies) ? armies.map((a: any) => [a.key ?? a.userId, a.value ?? a]) : Object.entries(armies);
//   for (const [k, v] of entries as [string, any][]) {
//     const score = v?.hostscore ?? v?.hostScore ?? v?.host_score;
//     if (score != null) out[String(k)] = Number(score);
//   }
//   return Object.keys(out).length ? out : null;
// }
//
// function handleMessage(conn: Conn, msg: any) {
//   const type: string = msg?.type || "unknown";
//   const st = conn.state;
//   st.messages++;
//   st.lastEventType = type;
//   st.lastEventAt = Date.now();
//   metrics.inc("euler_messages");
//   const b = battleFor(conn.uniqueId);
//   if (/LinkMicBattle|LinkMicArmies|BattlePunish|LinkMicMethod|LinkmicBattle/i.test(type)) {
//     st.battleMessages++;
//     st.lastBattleEvent = { type, t: Date.now(), data: msg.data };
//     const data = msg.data || {};
//     const scores = extractScores(data);
//     if (scores) st.lastScores = scores;
//     const action = data.action ?? data.battleAction;
//     const status = data.battleSettings?.status ?? data.battleSettings?.battleStatus;
//     const trigger = data.triggerReason ?? data.trigger_reason;
//     const endSignal =
//       (type === "WebcastLinkMicBattle" && (action === 5 || action === "FINISH" || action === 6 || action === "CUT_SHORT" || (typeof status === "number" && status >= 2))) ||
//       (type === "WebcastLinkMicArmies" && (trigger === 2 || trigger === "BATTLE_END"));
//     if (endSignal && !st.battleEndSeenAt) {
//       st.battleEndSeenAt = Date.now();
//       logEvent("euler_battle_end_signal", { host: conn.uniqueId, msgType: type, action, status, trigger, battleId: b?.battleId });
//     }
//     appendJsonl(`ws/euler_${conn.uniqueId}.jsonl`, { t: Date.now(), source: "euler-ws", type, data: msg.data });
//   } else if (type === "roomInfo" || type === "workerInfo" || type === "tiktok.connect") {
//     appendJsonl(`ws/euler_${conn.uniqueId}.jsonl`, { t: Date.now(), source: "euler-ws", type, data: msg.data });
//   } else {
//     // sonstige Events nur zählen, nicht speichern (Chat/Likes/Member)
//     metrics.inc(`euler_other:${type}`);
//   }
//   if (b) b.sources.euler = st;
// }
//
// function connect(conn: Conn) {
//   if (!KEY) return;
//   conn.attempts++;
//   const url = `wss://ws.eulerstream.com?uniqueId=${encodeURIComponent(conn.uniqueId)}&apiKey=${KEY}`;
//   const ws = new WebSocket(url);
//   conn.ws = ws;
//   metrics.inc("euler_connect_attempts");
//   ws.onopen = () => {
//     conn.state.connected = true;
//     conn.state.connectedAt = Date.now();
//     conn.state.closeCode = null;
//     conn.state.closeReason = null;
//     if (conn.attempts > 1) conn.state.reconnects++;
//     logEvent("euler_connected", { host: conn.uniqueId, attempt: conn.attempts });
//     const b = battleFor(conn.uniqueId);
//     if (b) b.sources.euler = conn.state;
//   };
//   ws.onmessage = (e) => {
//     let j: any;
//     try {
//       j = JSON.parse(String(e.data));
//     } catch {
//       metrics.inc("euler_nonjson");
//       return;
//     }
//     const list = Array.isArray(j?.messages) ? j.messages : [j];
//     for (const m of list) handleMessage(conn, m);
//   };
//   ws.onclose = (e) => {
//     conn.state.connected = false;
//     conn.state.closeCode = e.code;
//     conn.state.closeReason = e.reason;
//     conn.ws = null;
//     metrics.inc(`euler_close:${e.code}`);
//     if (!conn.closedByUs) logEvent("euler_closed", { host: conn.uniqueId, code: e.code, reason: e.reason });
//     if (conn.closedByUs || NO_RETRY_CODES.has(e.code) || conn.attempts >= 5) {
//       if (!conn.closedByUs) conn.retryAt = Number.MAX_SAFE_INTEGER;
//       return;
//     }
//     conn.retryAt = Date.now() + (e.code === 4429 ? 20000 : 15000) * conn.attempts;
//   };
//   ws.onerror = () => metrics.inc("euler_errors");
// }
//
// // Wird regelmäßig aufgerufen. Bestehende Sockets bleiben, bis ihr Battle vorbei ist (kein Churn);
// // freie Slots werden mit den zuschauerstärksten neuen Battles gefüllt.
// export function reconcile() {
//   if (!KEY) return;
//   const live = activeBattles().filter((b) => !b.endedAt || Date.now() - b.endedAt < 30000);
//   const liveHosts = new Set(live.map((b) => b.hostDisplayId));
//   for (const [uid, c] of conns) {
//     if (!liveHosts.has(uid)) {
//       c.closedByUs = true;
//       c.ws?.close(1000, "battle over");
//       conns.delete(uid);
//     }
//   }
//   const free = Math.max(0, EULER_MAX - conns.size);
//   const wanted = [
//     ...conns.keys(),
//     ...live
//       .filter((b) => !conns.has(b.hostDisplayId))
//       .sort((a, b) => b.viewers - a.viewers)
//       .slice(0, free)
//       .map((b) => b.hostDisplayId),
//   ];
//   for (const uid of wanted) {
//     let c = conns.get(uid);
//     if (!c) {
//       c = { uniqueId: uid, ws: null, state: newState(), retryAt: 0, attempts: 0, closedByUs: false };
//       conns.set(uid, c);
//     }
//     const b = battleFor(uid);
//     if (b && !b.sources.euler) b.sources.euler = c.state;
//     if (!c.ws && Date.now() >= c.retryAt) connect(c);
//   }
// }
//
// export function eulerStatus() {
//   return {
//     enabled: !!KEY,
//     max: EULER_MAX,
//     connections: [...conns.values()].map((c) => ({
//       host: c.uniqueId,
//       connected: c.state.connected,
//       messages: c.state.messages,
//       battleMessages: c.state.battleMessages,
//       lastEventType: c.state.lastEventType,
//       closeCode: c.state.closeCode,
//       closeReason: c.state.closeReason,
//       attempts: c.attempts,
//     })),
//   };
// }
//
// export function startEuler() {
//   const timer = setInterval(reconcile, 5000);
//   return () => {
//     clearInterval(timer);
//     for (const c of conns.values()) {
//       c.closedByUs = true;
//       c.ws?.close(1000, "shutdown");
//     }
//   };
// }
//
