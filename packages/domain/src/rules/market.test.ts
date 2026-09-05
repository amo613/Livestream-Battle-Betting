import { describe, expect, it } from 'vitest';
import { isScoreJump, settle, shouldOpenMarket, tauS, type SettlementFacts } from './market.ts';

const base: SettlementFacts = {
  result: null,
  hostUserId: 'h',
  rivalUserId: 'r',
  endedAt: null,
  now: 1_000_000,
  lastTickAt: 999_000,
  roomOffline: false,
  cutShort: false,
  battleType: 1,
  anchors: 2,
  scoreA: 100,
  scoreB: 50,
};

describe('shouldOpenMarket', () => {
  it('nur laufende 1v1 mit ≥ 90 s', () => {
    expect(shouldOpenMarket({ battleType: 1, anchors: 2, tauS: 90, running: true })).toBe(true);
    expect(shouldOpenMarket({ battleType: 1, anchors: 2, tauS: 89, running: true })).toBe(false);
    expect(shouldOpenMarket({ battleType: 2, anchors: 2, tauS: 200, running: true })).toBe(false);
    expect(shouldOpenMarket({ battleType: 1, anchors: 3, tauS: 200, running: true })).toBe(false);
    expect(shouldOpenMarket({ battleType: 1, anchors: 2, tauS: 200, running: false })).toBe(false);
  });
});

describe('settle', () => {
  it('explizites Ergebnis: Host gewinnt ⇒ A, Rival gewinnt ⇒ B', () => {
    expect(settle({ ...base, result: { h: { result: 0, score: 100 }, r: { result: 1, score: 50 } } })).toEqual({ kind: 'win', winner: 'A' });
    expect(settle({ ...base, result: { h: { result: 1, score: 50 }, r: { result: 0, score: 100 } } })).toEqual({ kind: 'win', winner: 'B' });
    // nur eine Seite im Ergebnis reicht
    expect(settle({ ...base, result: { r: { result: 1, score: 50 } } })).toEqual({ kind: 'win', winner: 'A' });
  });
  it('Unentschieden ⇒ void draw, Scores spielen keine Rolle', () => {
    expect(settle({ ...base, result: { h: { result: 2, score: 100 }, r: { result: 2, score: 100 } } })).toEqual({ kind: 'void', reason: 'draw' });
  });
  it('Void-Gründe vor Ergebnis: non_1v1, cut_short; Offline nur ohne Ergebnis', () => {
    expect(settle({ ...base, battleType: 2 })).toEqual({ kind: 'void', reason: 'non_1v1' });
    expect(settle({ ...base, anchors: 3 })).toEqual({ kind: 'void', reason: 'non_1v1' });
    expect(settle({ ...base, cutShort: true, result: { h: { result: 0, score: 1 } } })).toEqual({ kind: 'void', reason: 'cut_short' });
    expect(settle({ ...base, roomOffline: true })).toEqual({ kind: 'void', reason: 'room_offline' });
    expect(settle({ ...base, roomOffline: true, result: { h: { result: 0, score: 1 } } })).toEqual({ kind: 'win', winner: 'A' });
  });
  it('Timeouts: 60 s nach Ende ohne Ergebnis ⇒ no_result; 30 s ohne Tick im Lauf ⇒ data_gap', () => {
    expect(settle({ ...base, endedAt: 950_000 })).toEqual({ kind: 'pending' }); // 50 s her
    expect(settle({ ...base, endedAt: 939_999 })).toEqual({ kind: 'void', reason: 'no_result' }); // 60,001 s her
    expect(settle({ ...base, lastTickAt: 969_999 })).toEqual({ kind: 'void', reason: 'data_gap' });
    expect(settle({ ...base, lastTickAt: 970_001 })).toEqual({ kind: 'pending' });
  });
});

describe('tauS / isScoreJump', () => {
  it('Restzeit aus Start + Dauer', () => {
    expect(tauS(1_000_000, 301, 1_000_000)).toBe(301);
    expect(tauS(1_000_000, 301, 1_100_000)).toBe(201);
    expect(tauS(1_000_000, 301, 2_000_000)).toBe(0);
  });
  it('Sprung > 25 % des Gesamtscores', () => {
    expect(isScoreJump(100, 100, 100, 100)).toBe(false);
    expect(isScoreJump(100, 100, 170, 100)).toBe(true); // Δlead 70 > 270/4 = 67,5
    expect(isScoreJump(100, 100, 160, 100)).toBe(false); // 60 < 260/4 = 65
    expect(isScoreJump(0, 0, 0, 0)).toBe(false);
  });
});
