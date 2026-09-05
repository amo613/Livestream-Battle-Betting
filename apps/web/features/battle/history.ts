// Chart-Backfill beim Seitenaufruf: die Engine hält die volle Historie eines Battles.
import type { HistoryResponse } from '../../lib/api-types.ts';
import { engineHttpOrigin } from '../../lib/ws-client.ts';

export const fetchHistory = async (battleId: string): Promise<HistoryResponse | null> => {
  try {
    const res = await fetch(`${engineHttpOrigin()}/api/battles/${encodeURIComponent(battleId)}/history`);
    if (!res.ok) return null;
    const json = (await res.json()) as HistoryResponse;
    return Array.isArray(json.history) ? { battleId, history: json.history, priceHistory: json.priceHistory ?? [] } : null;
  } catch {
    return null; // Engine nicht erreichbar — Snapshot-Punkte reichen für den Anfang
  }
};
