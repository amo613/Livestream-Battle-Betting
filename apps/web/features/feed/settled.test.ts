import { describe, expect, it } from 'vitest';
import type { BattleSummary } from '@cbm/domain/types';
import { SETTLED_TTL_MS, settledLabel, splitFeed } from './settled.ts';

const battle = (id: string, over: Partial<BattleSummary>): BattleSummary =>
  ({ battleId: id, status: 'running', winner: null, voidReason: null, endMs: null, ...over }) as BattleSummary;

describe('settled feed', () => {
  it('Label: Gewinner, Erstattung mit Grund, sonst Ergebnis ausstehend', () => {
    expect(settledLabel(battle('1', { status: 'resolved', winner: 'A' }))).toBe('Winner A');
    expect(settledLabel(battle('2', { status: 'void', voidReason: 'room_offline' }))).toBe('Refunded · offline');
    expect(settledLabel(battle('3', { status: 'void', voidReason: 'data_gap' }))).toBe('Refunded · data gap');
    expect(settledLabel(battle('4', { status: 'ended' }))).toBe('Ended · awaiting result');
  });
  it('laufende oben, abgeschlossene unten nach Endzeit, erinnerte nur innerhalb der 2 Minuten', () => {
    const now = 1_000_000;
    const battles = [battle('live', {}), battle('old', { status: 'resolved', winner: 'B', endMs: now - 30_000 }), battle('new', { status: 'void', voidReason: 'draw', endMs: now - 5_000 })];
    const remembered = [
      { battle: battle('gone', { status: 'resolved', winner: 'A', endMs: now - 90_000 }), since: now - 60_000 },
      { battle: battle('expired', { status: 'void', voidReason: 'no_result', endMs: now - 300_000 }), since: now - SETTLED_TTL_MS - 1 },
      { battle: battle('old', { status: 'resolved', winner: 'B', endMs: now - 30_000 }), since: now - 10_000 }, // Duplikat zu einem noch vorhandenen
    ];
    const { live, settled } = splitFeed(battles, remembered, now);
    expect(live.map((b) => b.battleId)).toEqual(['live']);
    expect(settled.map((b) => b.battleId)).toEqual(['new', 'old', 'gone']);
  });
});
