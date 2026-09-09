// Poll-Intervall nach Restzeit (PLAN.md §2 Schritt 3, entschieden 09.09.2026): in den ersten Minuten reicht alle 2 s, in der
// Schlussphase entscheidet ein Geschenk-Schub das Battle, dann zählt jede Zehntelsekunde. Gemessen 09.09.2026: TikTok liefert
// bei 250 ms frische Stände, der 2-s-Poller verpasste fast die Hälfte und sah den Rest im Median 450 ms später.
import { env } from "@cbm/domain/env";

export const POLL_MS = env.POLL_MS;
export const POLL_FAST_MS = 500;
export const POLL_FASTEST_MS = 250;
export const FAST_BELOW_TAU_S = 60;
export const FASTEST_BELOW_TAU_S = 20;

export type PollTier = "2000" | "500" | "250";

/** Intervall für ein Battle mit Restzeit τ (null: Timing unbekannt oder kein Battle ⇒ Grundtakt). */
export const pollIntervalMs = (tauS: number | null): number => {
  if (tauS === null || tauS > FAST_BELOW_TAU_S) return POLL_MS;
  return tauS > FASTEST_BELOW_TAU_S ? POLL_FAST_MS : POLL_FASTEST_MS;
};

/** Metrik-Stufe zum Intervall (für /health: Anfragen, Fehler, Antwortzeiten je Stufe). */
export const pollTier = (intervalMs: number): PollTier => (intervalMs <= POLL_FASTEST_MS ? "250" : intervalMs <= POLL_FAST_MS ? "500" : "2000");
