import { Keypair } from '@solana/web3.js';
import { describe, expect, it } from 'vitest';
import { signTick, toWire } from '@cbm/domain/program/signed-tick';
import { fetchSignedTick } from './engine.ts';

const reply = (status: number, body?: unknown) => (async () => new Response(body === undefined ? null : JSON.stringify(body), { status })) as unknown as typeof fetch;

describe('fetchSignedTick', () => {
  it('liefert den Tick aus dem Drahtformat', async () => {
    const s = signTick({ battleId: 7n, tickId: 3n, issuedTs: 1, tauS: 100, scoreA: 1n, scoreB: 2n, pModelBps: 5000 }, Keypair.generate().secretKey);
    const r = await fetchSignedTick(7n, reply(200, toWire(s)));
    expect(r.ok && r.signed.tick.tickId).toBe(3n);
  });
  it('404 ⇒ unknown_market, 409 ⇒ not_tradable', async () => {
    expect(await fetchSignedTick(7n, reply(404, { error: 'unknown_market' }))).toEqual({ ok: false, reason: 'unknown_market' });
    expect(await fetchSignedTick(7n, reply(409, { error: 'not_tradable' }))).toEqual({ ok: false, reason: 'not_tradable' });
  });
  it('Engine weg oder 500 ⇒ unavailable statt Ausnahme', async () => {
    expect(await fetchSignedTick(7n, reply(500))).toEqual({ ok: false, reason: 'unavailable' });
    expect(await fetchSignedTick(7n, (async () => { throw new Error('fetch failed'); }) as unknown as typeof fetch)).toEqual({ ok: false, reason: 'unavailable' });
  });
});
