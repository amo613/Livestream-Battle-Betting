import { describe, expect, it } from 'vitest';
import { engineHttpOrigin, parseWsMessage, reviveMarket } from './ws-client.ts';

const market = {
  battleId: '7',
  pubkey: 'M',
  status: 'open',
  priceABps: 6400,
  pModelBps: 6300,
  tickId: 12,
  tauS: 100,
  l: '10000000000',
  rA: '7500000000',
  rB: '13333333334',
  sharesOutA: '1',
  sharesOutB: '2',
  collateralIn: '3',
  eMax: '4000000000',
  feeBps: 150,
  winner: null,
  priceHistory: [{ t: 1, pA: 6400 }],
};

describe('ws-client', () => {
  it('belebt bigint-Strings einer market-Nachricht wieder', () => {
    const msg = parseWsMessage(JSON.stringify({ type: 'market', t: 1, market }));
    expect(msg?.type).toBe('market');
    if (msg?.type !== 'market') throw new Error();
    expect(msg.market.l).toBe(10_000_000_000n);
    expect(msg.market.rB).toBe(13_333_333_334n);
    expect(msg.market.eMax).toBe(4_000_000_000n);
    expect(msg.market.priceABps).toBe(6400); // number bleibt number
  });

  it('snapshot: alle Märkte werden belebt, Battles unverändert', () => {
    const msg = parseWsMessage(JSON.stringify({ type: 'snapshot', t: 1, battles: [{ battleId: 'b' }], markets: [market, market] }));
    if (msg?.type !== 'snapshot') throw new Error();
    expect(msg.markets.every((m) => typeof m.sharesOutA === 'bigint')).toBe(true);
    expect(msg.battles).toEqual([{ battleId: 'b' }]);
  });

  it('kaputtes JSON und unbekannter Typ ⇒ null', () => {
    expect(parseWsMessage('{')).toBeNull();
    expect(parseWsMessage(JSON.stringify({ type: 'nope' }))).toBeNull();
    expect(parseWsMessage('null')).toBeNull();
  });

  it('reviveMarket ist idempotent für bigint-Eingaben', () => {
    const once = reviveMarket(market as never);
    expect(reviveMarket(once).rA).toBe(7_500_000_000n);
  });

  it('engineHttpOrigin: ws → http, wss → https', () => {
    expect(engineHttpOrigin('ws://localhost:3210/ws')).toBe('http://localhost:3210');
    expect(engineHttpOrigin('wss://engine.example.com/ws')).toBe('https://engine.example.com');
  });
});
