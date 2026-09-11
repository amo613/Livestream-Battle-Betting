// Feed-Aufteilung: oben nur laufende Battles, darunter der eingeklappte Settled-Block (aufgelöst, erstattet,
// Ergebnis ausstehend). Entfernte Battles bleiben SETTLED_TTL_MS sichtbar, damit das Ergebnis nicht verschwindet,
// bevor jemand es gesehen hat (die Engine räumt ein Battle 60 s nach dem Abschluss aus dem Snapshot).
import type { BattleSummary } from '@cbm/domain/types';

export const SETTLED_TTL_MS = 120_000;

export interface SettledEntry {
  battle: BattleSummary;
  /** Zeitpunkt, ab dem die 2-Minuten-Frist läuft: Entfernung aus dem Snapshot oder Battle-Ende */
  since: number;
}

export const VOID_TEXT: Record<string, string> = {
  room_offline: 'offline',
  cut_short: 'cut short',
  no_result: 'no result',
  data_gap: 'data gap',
  non_1v1: 'not 1v1',
  draw: 'draw',
  unreachable: 'chain unreachable',
};

/** Kurzer Grund für die Oberfläche (Duell-Panel, Ticket, Portfolio). */
export const voidReasonText = (reason: string | null | undefined): string => VOID_TEXT[reason ?? ''] ?? (reason || 'void');

/** Ein Satz je Grund: was passiert ist. Der zweite Satz (Einsatz zurück) ist immer gleich (PLAN §15.2). */
export const VOID_EXPLANATION: Record<string, string> = {
  room_offline: 'The stream went offline before the battle ended, so TikTok never produced a result.',
  cut_short: 'The battle was cut short by the creators before the clock ran out.',
  no_result: 'The battle ended, but TikTok did not publish a result within 60 seconds.',
  data_gap: 'We lost the live data for more than 30 seconds, so the result could not be verified.',
  non_1v1: 'This turned out not to be a 1v1 battle, which is the only format we settle.',
  draw: 'The battle ended in a draw. There is no winning side to pay out.',
  unreachable: 'The result was known, but the settlement could not be written to the chain in time.',
};

export const REFUND_NOTE = 'Every stake was refunded at cost, automatically. Fees paid on trades are not refunded.';

export const voidExplanation = (reason: string | null | undefined): string => VOID_EXPLANATION[reason ?? ''] ?? 'The market could not be settled with a winner.';

/** Statuszeile für eine abgeschlossene Zeile: nur, was die Daten wirklich hergeben. */
export const settledLabel = (b: BattleSummary): string => {
  if (b.status === 'resolved' && b.winner) return `Winner ${b.winner}`;
  if (b.status === 'void') return `Refunded · ${voidReasonText(b.voidReason)}`;
  return 'Ended · awaiting result';
};

/** Laufende Battles oben, alles andere (inkl. noch erinnerter entfernter) unten, jüngstes Ende zuerst, TTL beachtet. */
export const splitFeed = (
  battles: BattleSummary[],
  remembered: SettledEntry[],
  now: number,
): { live: BattleSummary[]; settled: BattleSummary[] } => {
  const live = battles.filter((b) => b.status === 'running');
  const present = battles.filter((b) => b.status !== 'running').map((b) => ({ battle: b, since: b.endMs ?? now }));
  const presentIds = new Set(present.map((e) => e.battle.battleId));
  const kept = remembered.filter((e) => !presentIds.has(e.battle.battleId) && now - e.since < SETTLED_TTL_MS);
  const settled = [...present, ...kept]
    .sort((x, y) => (y.battle.endMs ?? y.since) - (x.battle.endMs ?? x.since))
    .map((e) => e.battle);
  return { live, settled };
};
