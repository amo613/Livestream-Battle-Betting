// WebSocket zur Engine: Nachrichten parsen, bigint-Strings wiederbeleben, mit Backoff
// neu verbinden. Reine Funktionen (parse/revive) sind getestet; connect ist dünn.
import type { MarketState, WsMessage } from '@cbm/domain/types';

const BIGINT_FIELDS = ['l', 'rA', 'rB', 'sharesOutA', 'sharesOutB', 'collateralIn', 'eMax'] as const;

/** Über den Draht kommen bigint-Felder als String — hier werden sie wieder bigint. */
export const reviveMarket = (m: MarketState): MarketState => {
  const out = { ...m };
  for (const k of BIGINT_FIELDS) out[k] = BigInt(m[k]);
  return out;
};

const TYPES = new Set(['snapshot', 'battle', 'market', 'removed']);

/** Trust-Boundary: unbekannter Typ ⇒ null (wird ignoriert), sonst typisierte Nachricht. */
export const parseWsMessage = (raw: string): WsMessage | null => {
  let msg: WsMessage;
  try {
    msg = JSON.parse(raw) as WsMessage;
  } catch {
    return null;
  }
  if (!msg || typeof msg !== 'object' || !TYPES.has(msg.type)) return null;
  if (msg.type === 'market') return { ...msg, market: reviveMarket(msg.market) };
  if (msg.type === 'snapshot') return { ...msg, markets: msg.markets.map(reviveMarket) };
  return msg;
};

export const WS_URL = process.env.NEXT_PUBLIC_WS_URL || 'ws://localhost:3210/ws';

/** http(s)-Origin der Engine für REST-Backfill (History). */
export const engineHttpOrigin = (wsUrl = WS_URL): string => {
  const u = new URL(wsUrl);
  u.protocol = u.protocol === 'wss:' ? 'https:' : 'http:';
  return u.origin;
};

export type WsStatus = 'connecting' | 'open' | 'closed';

const BACKOFF_MS = [1_000, 2_000, 4_000, 8_000, 15_000];

/** Verbindet, liefert Nachrichten an `onMessage`; gibt eine Stop-Funktion zurück. */
export const connectWs = (
  url: string,
  onMessage: (msg: WsMessage) => void,
  onStatus: (s: WsStatus) => void,
): (() => void) => {
  let attempt = 0;
  let stopped = false;
  let socket: WebSocket | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const open = () => {
    if (stopped) return;
    onStatus('connecting');
    socket = new WebSocket(url);
    socket.onopen = () => {
      attempt = 0;
      onStatus('open');
    };
    socket.onmessage = (ev) => {
      const msg = parseWsMessage(String(ev.data));
      if (msg) onMessage(msg);
    };
    socket.onclose = () => {
      onStatus('closed');
      if (stopped) return;
      const delay = BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)] ?? 15_000;
      attempt += 1;
      timer = setTimeout(open, delay);
    };
    socket.onerror = () => socket?.close();
  };
  open();

  return () => {
    stopped = true;
    clearTimeout(timer);
    socket?.close();
  };
};
