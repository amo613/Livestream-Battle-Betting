import { describe, expect, it } from 'vitest';
import type { BattleSummary, MarketState, WsMessage } from '@cbm/domain/types';
import { SETTLED_TTL_MS } from '../features/feed/settled.ts';
import { createLiveStore, pickLiveBattle } from './live-store.tsx';

const battle = (id: string, over: Partial<BattleSummary> = {}): BattleSummary => ({ battleId: id, status: 'running', history: [{ t: 1, a: 0, b: 0 }], ...over }) as BattleSummary;
const market = (id: string): MarketState => ({ battleId: id, status: 'open', priceHistory: [{ t: 1, pA: 5000 }] }) as MarketState;
const msg = (m: Partial<WsMessage>): WsMessage => ({ t: Date.now(), ...m }) as WsMessage;

describe('live store', () => {
  it('nach `removed` legt ein verspäteter battle/market-Push das Battle nicht wieder an', () => {
    const store = createLiveStore();
    store.apply(msg({ type: 'snapshot', battles: [battle('1'), battle('2')], markets: [market('1')] }));
    store.apply(msg({ type: 'removed', battleId: '1' }));
    expect(store.getSnapshot().battles['1']).toBeUndefined();
    expect(store.getSnapshot().settled.map((e) => e.battle.battleId)).toEqual(['1']);
    store.apply(msg({ type: 'battle', battle: battle('1', { status: 'void', voidReason: 'data_gap' }) }));
    store.apply(msg({ type: 'market', market: market('1') }));
    expect(store.getSnapshot().battles['1']).toBeUndefined();
    expect(store.getSnapshot().markets['1']).toBeUndefined();
    expect(store.getSnapshot().battles['2']).toBeDefined();
  });
  it('erinnerte Battles verfallen nach 2 Minuten (beim nächsten removed geprüft)', () => {
    const store = createLiveStore();
    store.apply(msg({ type: 'snapshot', battles: [battle('1'), battle('2')], markets: [] }));
    store.apply(msg({ type: 'removed', battleId: '1' }));
    const since = store.getSnapshot().settled[0]!.since;
    // zweites removed weit später: das erste ist verfallen, das zweite bleibt
    const later = since + SETTLED_TTL_MS + 1;
    const orig = Date.now;
    Date.now = () => later;
    try {
      store.apply(msg({ type: 'removed', battleId: '2' }));
    } finally {
      Date.now = orig;
    }
    expect(store.getSnapshot().settled.map((e) => e.battle.battleId)).toEqual(['2']);
  });
  it('slim-Pushes hängen den letzten Punkt an, volle Verläufe ersetzen', () => {
    const store = createLiveStore();
    store.apply(msg({ type: 'snapshot', battles: [battle('1', { history: [{ t: 1, a: 0, b: 0 }, { t: 2, a: 1, b: 0 }] })], markets: [] }));
    store.apply(msg({ type: 'battle', battle: battle('1', { history: [{ t: 3, a: 2, b: 0 }] }) }));
    expect(store.getSnapshot().battles['1']!.history.map((p) => p.t)).toEqual([1, 2, 3]);
    store.apply(msg({ type: 'battle', battle: battle('1', { history: [{ t: 3, a: 2, b: 0 }] }) })); // Duplikat
    expect(store.getSnapshot().battles['1']!.history.map((p) => p.t)).toEqual([1, 2, 3]);
  });
});

describe('pickLiveBattle', () => {
  const initial = { battle: battle('1', { streamUrlA: 'https://a.flv' } as Partial<BattleSummary>), market: market('1') };
  it('vor dem ersten Snapshot zählt der Erstzustand, danach nur der Socket', () => {
    const store = createLiveStore();
    expect(pickLiveBattle(store.getSnapshot(), '1', initial).battle?.streamUrlA).toBe('https://a.flv');
    expect(pickLiveBattle(store.getSnapshot(), '1', null).battle).toBeNull();
    store.apply(msg({ type: 'snapshot', battles: [battle('2')], markets: [] }));
    expect(pickLiveBattle(store.getSnapshot(), '1', initial).battle).toBeNull(); // Snapshot kennt es nicht ⇒ weg
    store.apply(msg({ type: 'battle', battle: battle('1', { status: 'ended' }) }));
    expect(pickLiveBattle(store.getSnapshot(), '1', initial).battle?.status).toBe('ended'); // Socket gewinnt
  });
});
