// Server-seitiger Zugriff auf die Engine (PLAN.md §13): signierter Tick für buy_with_tick/sell_with_tick.
// 404 = Markt unbekannt (zu, entfernt), 409 = gerade nicht handelbar (pausiert, Auflösung läuft),
// 'unavailable' = Engine nicht erreichbar oder Fehler: der Nutzer sieht einen klaren Hinweis statt einer Roh-Meldung.
import { env } from '@cbm/domain/env';
import { fromWire, type SignedTick, type SignedTickWire } from '@cbm/domain/program/signed-tick';
import type { BattleSummary, MarketState } from '@cbm/domain/types';
import { reviveMarket } from './ws-client.ts';

export type SignedTickResult = { ok: true; signed: SignedTick } | { ok: false; reason: 'unknown_market' | 'not_tradable' | 'unavailable' };

export const fetchSignedTick = async (battleId: bigint, fetchImpl: typeof fetch = fetch): Promise<SignedTickResult> => {
  try {
    const res = await fetchImpl(`${env.ENGINE_URL}/api/markets/${battleId}/tick`, { signal: AbortSignal.timeout(5_000) });
    if (res.status === 404) return { ok: false, reason: 'unknown_market' };
    if (res.status === 409) return { ok: false, reason: 'not_tradable' };
    if (!res.ok) throw new Error(`engine tick ${res.status}`);
    return { ok: true, signed: fromWire((await res.json()) as SignedTickWire) };
  } catch (err) {
    console.warn('[engine] signed tick:', err instanceof Error ? err.message : err);
    return { ok: false, reason: 'unavailable' };
  }
};

export interface BattleState {
  battle: BattleSummary;
  market: MarketState | null;
}

/** Erstzustand der Battle-Seite (PLAN §15.6): Battle und Markt aus dem Spiegel der Engine, damit HTML, Chart und Player
 *  sofort stehen und nicht erst nach WebSocket und Snapshot. null ⇒ die Seite verhält sich wie vorher (wartet auf den Socket). */
export const fetchBattleState = async (battleId: string, fetchImpl: typeof fetch = fetch): Promise<BattleState | null> => {
  try {
    const res = await fetchImpl(`${env.ENGINE_URL}/api/battles/${encodeURIComponent(battleId)}`, { signal: AbortSignal.timeout(1_500) });
    if (!res.ok) return null;
    const json = (await res.json()) as { battle: BattleSummary; market: MarketState | null };
    return { battle: json.battle, market: json.market ? reviveMarket(json.market) : null };
  } catch (err) {
    console.warn('[engine] battle state:', err instanceof Error ? err.message : err);
    return null;
  }
};
