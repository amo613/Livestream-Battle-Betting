import { describe, expect, it } from 'vitest';
import { rankUsers, weekStartMs, type RankTrade } from './ranking.ts';

const NOW = Date.UTC(2026, 8, 9, 12); // Mittwoch, 9. September 2026
const t = (user: string, market: string, kind: 'buy' | 'sell' | 'claim', shares: number, collateral: number, at: number, winner: 'A' | 'B' | null = 'A', status: RankTrade['status'] = 'resolved'): RankTrade => ({
  user,
  market,
  side: 'A',
  kind,
  shares: BigInt(shares),
  collateral: BigInt(collateral),
  t: at,
  status,
  winner,
});

describe('ranking', () => {
  it('Wochenstart ist Montag 00:00 UTC', () => {
    expect(new Date(weekStartMs(NOW)).toISOString()).toBe('2026-09-07T00:00:00.000Z');
    expect(new Date(weekStartMs(Date.UTC(2026, 8, 7, 0, 30))).toISOString()).toBe('2026-09-07T00:00:00.000Z'); // Montag früh
    expect(new Date(weekStartMs(Date.UTC(2026, 8, 6, 23))).toISOString()).toBe('2026-08-31T00:00:00.000Z'); // Sonntag spät
  });
  it('Woche filtert alte Trades weg; Serie folgt der Reihenfolge der Märkte', () => {
    const old = weekStartMs(NOW) - 3_600_000;
    const trades = [
      t('u', 'm1', 'buy', 10, 8, old),
      t('u', 'm1', 'claim', 10, 10, old + 1), // +2, letzte Woche
      t('u', 'm2', 'buy', 10, 8, NOW - 3000),
      t('u', 'm2', 'claim', 10, 10, NOW - 2000), // +2, jüngster Markt
      t('u', 'm3', 'buy', 10, 8, NOW - 9000, 'B'), // Verlierer-Seite, −8, älter
      t('v', 'm2', 'buy', 5, 4, NOW - 1000),
      t('v', 'm2', 'claim', 5, 5, NOW - 500), // +1
    ];
    const all = rankUsers(trades, 'all', NOW);
    expect(all.map((r) => [r.user, r.realized, r.streak])).toEqual([
      ['v', 1n, 1],
      ['u', -4n, 1], // +2 (m2, jüngst) bricht bei m3 (−8) ab ⇒ Serie 1
    ]);
    const week = rankUsers(trades, 'week', NOW);
    expect(week.find((r) => r.user === 'u')).toMatchObject({ realized: -6n, marketCount: 2, tradeCount: 3 }); // m2 buy+claim, m3 buy
  });
  it('offene Märkte zählen nicht, Nutzer ohne abgeschlossenen Markt fehlen', () => {
    expect(rankUsers([t('u', 'm', 'buy', 1, 1, NOW, null, 'open')], 'all', NOW)).toEqual([]);
  });
});
