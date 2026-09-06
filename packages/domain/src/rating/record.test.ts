import { describe, expect, it } from 'vitest';
import { creatorRecord, outcomeFor, type RecordBattle } from './record.ts';

const b = (creatorA: string, creatorB: string, status: string, winner: 'A' | 'B' | null, a = 100, bScore = 50): RecordBattle => ({ creatorA, creatorB, status, winner, finalScoreA: a, finalScoreB: bScore });

describe('creator record', () => {
  it('Sieg, Niederlage, Void, offen aus Sicht des Creators', () => {
    expect(outcomeFor(b('me', 'x', 'resolved', 'A'), 'me')).toBe('win');
    expect(outcomeFor(b('x', 'me', 'resolved', 'A'), 'me')).toBe('loss');
    expect(outcomeFor(b('me', 'x', 'void', null), 'me')).toBe('void');
    expect(outcomeFor(b('me', 'x', 'running', null), 'me')).toBeNull();
  });
  it('Bilanz: neueste zuerst, Serie bricht bei der ersten anderen Entscheidung, Voids zählen nicht', () => {
    const battles = [
      b('me', 'x', 'resolved', 'A', 300, 10), // Sieg (neuestes)
      b('me', 'y', 'void', null),
      b('z', 'me', 'resolved', 'B', 5, 200), // Sieg als B
      b('me', 'w', 'resolved', 'B', 20, 90), // Niederlage
      b('me', 'v', 'resolved', 'A', 80, 1), // Sieg
    ];
    const r = creatorRecord(battles, 'me');
    expect(r).toEqual({ wins: 3, losses: 1, voids: 1, winRate: 0.75, streak: 2, avgScore: 150 }); // (300+200+20+80)/4
  });
  it('ohne entschiedene Battles: Quote null, Serie 0', () => {
    expect(creatorRecord([b('me', 'x', 'running', null)], 'me')).toEqual({ wins: 0, losses: 0, voids: 0, winRate: null, streak: 0, avgScore: null });
  });
});
