'use client';
// Minimaler Live-Store ohne neue Dependency: ein externer Store + useSyncExternalStore.
// Ein WebSocket pro Tab (im Root-Layout gemountet); Seiten lesen per Hook.
import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import type { BattleSummary, MarketState, WsMessage } from '@cbm/domain/types';
import { SETTLED_TTL_MS, type SettledEntry } from '../features/feed/settled.ts';
import { connectWs, WS_URL, type WsStatus } from './ws-client.ts';

export interface LiveState {
  battles: Record<string, BattleSummary>;
  markets: Record<string, MarketState>;
  status: WsStatus;
  /** Zeitpunkt der letzten Nachricht (ms), 0 ohne Verbindung */
  lastMessageAt: number;
  /** aus dem Snapshot entfernte Battles, noch SETTLED_TTL_MS für den Settled-Block sichtbar */
  settled: SettledEntry[];
}

const EMPTY: LiveState = { battles: {}, markets: {}, status: 'connecting', lastMessageAt: 0, settled: [] };
const HISTORY_MAX = 400;

/** Die Engine schickt je Tick nur den letzten Verlaufspunkt; volle Verläufe kommen mit dem Snapshot oder per /history. */
const mergeTail = <P extends { t: number }>(prev: P[] | undefined, incoming: P[]): P[] => {
  if (!prev || incoming.length !== 1) return incoming;
  const last = incoming[0]!;
  if (prev.length && prev[prev.length - 1]!.t >= last.t) return prev;
  return [...prev.slice(-(HISTORY_MAX - 1)), last];
};

export const createLiveStore = (initial: LiveState = EMPTY) => {
  let state = initial;
  const listeners = new Set<() => void>();
  const set = (next: LiveState) => {
    state = next;
    for (const l of listeners) l();
  };
  return {
    getSnapshot: () => state,
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    setStatus: (status: WsStatus) => set({ ...state, status }),
    apply: (msg: WsMessage) => {
      const t = Date.now();
      switch (msg.type) {
        case 'snapshot':
          set({
            ...state,
            lastMessageAt: t,
            battles: Object.fromEntries(msg.battles.map((b) => [b.battleId, b])),
            markets: Object.fromEntries(msg.markets.map((m) => [m.battleId, m])),
          });
          break;
        case 'battle': {
          const b = msg.battle;
          if (state.settled.some((e) => e.battle.battleId === b.battleId)) break; // schon entfernt: kein Wiedereinstieg
          const merged = { ...b, history: mergeTail(state.battles[b.battleId]?.history, b.history) };
          set({ ...state, lastMessageAt: t, battles: { ...state.battles, [b.battleId]: merged } });
          break;
        }
        case 'market': {
          const m = msg.market;
          if (state.settled.some((e) => e.battle.battleId === m.battleId)) break;
          const merged = { ...m, priceHistory: mergeTail(state.markets[m.battleId]?.priceHistory, m.priceHistory) };
          set({ ...state, lastMessageAt: t, markets: { ...state.markets, [m.battleId]: merged } });
          break;
        }
        case 'removed': {
          const battles = { ...state.battles };
          const markets = { ...state.markets };
          const gone = battles[msg.battleId];
          delete battles[msg.battleId];
          delete markets[msg.battleId];
          const settled = state.settled.filter((e) => e.battle.battleId !== msg.battleId && t - e.since < SETTLED_TTL_MS);
          if (gone) settled.push({ battle: gone, since: t });
          set({ ...state, lastMessageAt: t, battles, markets, settled });
          break;
        }
      }
    },
  };
};

export type LiveStore = ReturnType<typeof createLiveStore>;

const Ctx = createContext<LiveStore | null>(null);

export function LiveProvider({ children }: { children: ReactNode }) {
  const store = useMemo(() => createLiveStore(), []);
  // Cleanup schließt den Socket; StrictMode verbindet im Dev-Modus einmal neu, das ist korrekt und billig.
  useEffect(() => connectWs(WS_URL, store.apply, store.setStatus), [store]);
  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

export const useLive = (): LiveState => {
  const store = useContext(Ctx);
  if (!store) throw new Error('LiveProvider fehlt');
  return useSyncExternalStore(store.subscribe, store.getSnapshot, () => EMPTY);
};

/** Battle der Seite: aus dem Socket, sonst der serverseitig gelieferte Erstzustand, solange noch kein Snapshot da ist.
 *  Nach dem ersten Snapshot zählt nur der Socket: fehlt das Battle dort, ist es weg (nicht ewig den Erstzustand zeigen). */
export const pickLiveBattle = (s: LiveState, battleId: string, initial: { battle: BattleSummary; market: MarketState | null } | null): { battle: BattleSummary | null; market: MarketState | null } => {
  const live = s.battles[battleId];
  if (live) return { battle: live, market: s.markets[battleId] ?? null };
  if (initial && s.lastMessageAt === 0) return { battle: initial.battle, market: initial.market };
  return { battle: null, market: null };
};

export const useLiveBattle = (battleId: string, initial: { battle: BattleSummary; market: MarketState | null } | null = null): { battle: BattleSummary | null; market: MarketState | null; status: WsStatus } => {
  const s = useLive();
  return { ...pickLiveBattle(s, battleId, initial), status: s.status };
};
