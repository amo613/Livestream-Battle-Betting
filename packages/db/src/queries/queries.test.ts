// Query-Builder ohne DB: drizzle.mock() liefert SQL per .toSQL(), ohne Verbindung.
import { describe, expect, it, vi } from 'vitest';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../schema.ts';

vi.mock('../client.ts', () => ({ db: drizzle.mock({ schema }) }));

const { insertTick, upsertBattle, upsertCreator, upsertMarket } = await import('./engine.ts');
const { marketsByPubkeys, tradesOnFinalizedMarkets } = await import('./web.ts');

describe('query builders', () => {
  it('upserts zielen auf die Primärschlüssel', () => {
    const c = upsertCreator({ userId: '1', displayId: 'a', nickname: 'A', avatar: null }, 5).toSQL();
    expect(c.sql).toMatch(/on conflict \("user_id"\) do update/);
    const b = upsertBattle({ battleId: '7681420487255739143', roomId: 'r', creatorA: '1', status: 'running', detectedMs: 5 }).toSQL();
    expect(b.sql).toMatch(/on conflict \("battle_id"\) do update/);
    expect(b.params).toContain('7681420487255739143');
    expect(upsertMarket({ battleId: 'b', pubkey: 'p', status: 'open', l0: 10n, pOpen: 5000, pLast: 5000, openedMs: 1, updatedMs: 1 }).toSQL().sql).toMatch(/on conflict/);
    expect(insertTick({ battleId: 'b', t: 1, scoreA: 1, scoreB: 2, tau: 3, pModel: 5000, source: 'selfmade-poll' }).toSQL().sql).toMatch(/do nothing/);
  });
  it('web reads: Trades nur auf abgeschlossenen Märkten, Markt-Lookup filtert per Pubkey', () => {
    const q = tradesOnFinalizedMarkets().toSQL();
    expect(q.sql).toMatch(/inner join "markets".*"status" in \(\$1, \$2\)/);
    expect(q.params).toEqual(['resolved', 'void']);
    expect((marketsByPubkeys(['p']) as unknown as { toSQL: () => { params: unknown[] } }).toSQL().params).toEqual(['p']);
  });
});
