// Signierter Oracle-Tick (PLAN.md §13): die Engine signiert den aktuellen Tick eines Markts mit dem Keeper-Key, die
// Web-App legt Signatur und Tick in die Trade-Transaktion, das Programm prüft beides (utils/ed25519.rs).
// Nachricht = Domain-Präfix "CBMTICK1" + Borsh(SignedTick); Byte-Layout ist Vertrag mit `state.rs::SignedTick`.
import { ed25519 } from '@noble/curves/ed25519';
import { Ed25519Program, PublicKey, type TransactionInstruction } from '@solana/web3.js';

/** Frische-Fenster des Programms (constants.rs): so alt darf der Tick sein, wenn die Transaktion landet. */
export const TICK_MAX_AGE_S = 5;
export const TICK_DOMAIN = Buffer.from('CBMTICK1', 'ascii');
export const SIGNED_TICK_LEN = 46;

export interface SignedTickFields {
  battleId: bigint;
  tickId: bigint;
  /** Unix-Sekunden der Signatur */
  issuedTs: number;
  tauS: number;
  scoreA: bigint;
  scoreB: bigint;
  pModelBps: number;
}

export interface SignedTick {
  tick: SignedTickFields;
  /** 64 Byte Ed25519-Signatur über encodeTickMessage(tick) */
  signature: Uint8Array;
  /** 32 Byte Pubkey des Signierers; das Programm verlangt config.keeper_authority */
  signer: Uint8Array;
}

/** Borsh-Bytes des SignedTick (46): u64 battle_id, u64 tick_id, i64 issued_ts, u32 tau_s, u64 score_a, u64 score_b, u16 p_model_bps. */
export const encodeSignedTick = (t: SignedTickFields): Buffer => {
  const b = Buffer.alloc(SIGNED_TICK_LEN);
  b.writeBigUInt64LE(t.battleId, 0);
  b.writeBigUInt64LE(t.tickId, 8);
  b.writeBigInt64LE(BigInt(t.issuedTs), 16);
  b.writeUInt32LE(t.tauS, 24);
  b.writeBigUInt64LE(t.scoreA, 28);
  b.writeBigUInt64LE(t.scoreB, 36);
  b.writeUInt16LE(t.pModelBps, 44);
  return b;
};

export const encodeTickMessage = (t: SignedTickFields): Buffer => Buffer.concat([TICK_DOMAIN, encodeSignedTick(t)]);

/** Signieren mit dem 64-Byte-Secret-Key eines web3.js-Keypairs (Seed = erste 32 Byte). */
export const signTick = (t: SignedTickFields, secretKey: Uint8Array): SignedTick => {
  const seed = secretKey.slice(0, 32);
  return { tick: t, signature: ed25519.sign(encodeTickMessage(t), seed), signer: ed25519.getPublicKey(seed) };
};

/** Signatur passt zu Tick und Signierer; ob der Signierer der Keeper ist, prüft das Programm gegen config.keeper_authority. */
export const verifyTick = (s: SignedTick): boolean => ed25519.verify(s.signature, encodeTickMessage(s.tick), s.signer);

/** Ed25519-Instruction, die direkt vor buy_with_tick/sell_with_tick in der Transaktion steht. */
export const signedTickIx = (s: SignedTick): TransactionInstruction =>
  Ed25519Program.createInstructionWithPublicKey({ publicKey: s.signer, message: encodeTickMessage(s.tick), signature: s.signature });

/** Drahtformat (Engine-Endpunkt, Web-Route): bigint als String, Signatur base64, Signierer base58. */
export interface SignedTickWire {
  tick: { battleId: string; tickId: string; issuedTs: number; tauS: number; scoreA: string; scoreB: string; pModelBps: number };
  signature: string;
  signer: string;
}

export const toWire = (s: SignedTick): SignedTickWire => ({
  tick: { battleId: s.tick.battleId.toString(), tickId: s.tick.tickId.toString(), issuedTs: s.tick.issuedTs, tauS: s.tick.tauS, scoreA: s.tick.scoreA.toString(), scoreB: s.tick.scoreB.toString(), pModelBps: s.tick.pModelBps },
  signature: Buffer.from(s.signature).toString('base64'),
  signer: new PublicKey(s.signer).toBase58(),
});

export const fromWire = (w: SignedTickWire): SignedTick => ({
  tick: { battleId: BigInt(w.tick.battleId), tickId: BigInt(w.tick.tickId), issuedTs: w.tick.issuedTs, tauS: w.tick.tauS, scoreA: BigInt(w.tick.scoreA), scoreB: BigInt(w.tick.scoreB), pModelBps: w.tick.pModelBps },
  signature: Uint8Array.from(Buffer.from(w.signature, 'base64')),
  signer: new PublicKey(w.signer).toBytes(),
});
