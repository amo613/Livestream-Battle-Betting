import { Keypair } from '@solana/web3.js';
import { describe, expect, it } from 'vitest';
import { SIGNED_TICK_LEN, encodeSignedTick, encodeTickMessage, fromWire, signTick, signedTickIx, toWire, verifyTick, type SignedTickFields } from './signed-tick.ts';

const tick: SignedTickFields = { battleId: 42n, tickId: 7n, issuedTs: 1_800_000_000, tauS: 120, scoreA: 5000n, scoreB: 1234n, pModelBps: 7250 };

describe('signed tick', () => {
  it('Borsh-Bytes: Reihenfolge und Breite wie state.rs::SignedTick (46 Byte, little endian)', () => {
    const b = encodeSignedTick(tick);
    expect(b.length).toBe(SIGNED_TICK_LEN);
    // Handgerechnet: 42 → 2a00…, 7 → 0700…, 1_800_000_000 = 0x6B49D200 → 00d2496b0000…, 120 = 0x78, 5000 = 0x1388, 1234 = 0x04d2, 7250 = 0x1c52
    expect(b.toString('hex')).toBe('2a00000000000000' + '0700000000000000' + '00d2496b00000000' + '78000000' + '8813000000000000' + 'd204000000000000' + '521c');
    expect(encodeTickMessage(tick).subarray(0, 8).toString('ascii')).toBe('CBMTICK1');
    expect(encodeTickMessage(tick).length).toBe(8 + SIGNED_TICK_LEN);
  });
  it('signieren und prüfen im Roundtrip; fremder Key und verändertes Feld fallen durch', () => {
    const keeper = Keypair.generate();
    const s = signTick(tick, keeper.secretKey);
    expect(s.signature.length).toBe(64);
    expect(Buffer.from(s.signer)).toEqual(Buffer.from(keeper.publicKey.toBytes()));
    expect(verifyTick(s)).toBe(true);
    expect(verifyTick({ ...s, signer: Keypair.generate().publicKey.toBytes() })).toBe(false);
    expect(verifyTick({ ...s, tick: { ...tick, pModelBps: 7251 } })).toBe(false);
  });
  it('Ed25519-Instruction hat das Layout, das utils/ed25519.rs erwartet (Pubkey @16, Signatur @48, Nachricht @112, Index 0xffff)', () => {
    const keeper = Keypair.generate();
    const s = signTick(tick, keeper.secretKey);
    const ix = signedTickIx(s);
    const d = Buffer.from(ix.data);
    expect(ix.keys).toEqual([]);
    expect(d[0]).toBe(1);
    expect([d.readUInt16LE(2), d.readUInt16LE(6), d.readUInt16LE(10), d.readUInt16LE(12)]).toEqual([48, 16, 112, 54]);
    expect([d.readUInt16LE(4), d.readUInt16LE(8), d.readUInt16LE(14)]).toEqual([0xffff, 0xffff, 0xffff]);
    expect(d.subarray(16, 48)).toEqual(Buffer.from(keeper.publicKey.toBytes()));
    expect(d.subarray(48, 112)).toEqual(Buffer.from(s.signature));
    expect(d.subarray(112)).toEqual(encodeTickMessage(tick));
  });
  it('Drahtformat: bigint als String, Signatur base64, verlustfrei', () => {
    const keeper = Keypair.generate();
    const s = signTick(tick, keeper.secretKey);
    const w = toWire(s);
    expect(w.tick.battleId).toBe('42');
    expect(w.signer).toBe(keeper.publicKey.toBase58());
    expect(typeof w.signature).toBe('string');
    const back = fromWire(JSON.parse(JSON.stringify(w)));
    expect(back.tick).toEqual(tick);
    expect(Buffer.from(back.signature)).toEqual(Buffer.from(s.signature));
    expect(Buffer.from(back.signer)).toEqual(Buffer.from(s.signer));
  });
});
