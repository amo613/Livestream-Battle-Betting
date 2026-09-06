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

const VOID_TEXT: Record<string, string> = {
  room_offline: 'offline',
  cut_short: 'cut short',
  no_result: 'no result',
  data_gap: 'data gap',
  non_1v1: 'not 1v1',
  draw: 'draw',
  unreachable: 'chain unreachable',
};

/** Statuszeile für eine abgeschlossene Zeile: nur, was die Daten wirklich hergeben. */
export const settledLabel = (b: BattleSummary): string => {
  if (b.status === 'resolved' && b.winner) return `Winner ${b.winner}`;
  if (b.status === 'void') return `Refunded · ${VOID_TEXT[b.voidReason ?? ''] ?? (b.voidReason ?? 'void')}`;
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
