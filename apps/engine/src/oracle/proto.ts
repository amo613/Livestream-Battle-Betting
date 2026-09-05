// Minimaler, generischer Protobuf-Wire-Decoder. Keine .proto-Dateien, keine Fremdlizenz.
// Feldnummern für die Battle-Nachrichten stammen aus dem öffentlich dokumentierten Webcast-Schema.
import { gunzipSync } from "node:zlib";

export interface Field {
  n: number;
  wt: number;
  v: bigint | Uint8Array | number;
}

export function decode(buf: Uint8Array): Field[] {
  const out: Field[] = [];
  let i = 0;
  const varint = (): bigint => {
    let r = 0n;
    let s = 0n;
    while (i < buf.length) {
      const b = buf[i++]!;
      r |= BigInt(b & 0x7f) << s;
      if (!(b & 0x80)) return r;
      s += 7n;
      if (s > 70n) throw new Error("varint too long");
    }
    throw new Error("eof");
  };
  while (i < buf.length) {
    const tag = varint();
    const n = Number(tag >> 3n);
    const wt = Number(tag & 7n);
    if (wt === 0) out.push({ n, wt, v: varint() });
    else if (wt === 1) {
      out.push({ n, wt, v: buf.slice(i, i + 8) });
      i += 8;
    } else if (wt === 2) {
      const len = Number(varint());
      out.push({ n, wt, v: buf.slice(i, i + len) });
      i += len;
    } else if (wt === 5) {
      out.push({ n, wt, v: buf.slice(i, i + 4) });
      i += 4;
    } else throw new Error("bad wire type " + wt);
  }
  return out;
}

const td = new TextDecoder();
export const str = (f?: Field) => (f && f.v instanceof Uint8Array ? td.decode(f.v) : null);
export const num = (f?: Field) => (f && typeof f.v === "bigint" ? Number(f.v) : null);
export const bytes = (f?: Field) => (f && f.v instanceof Uint8Array ? f.v : null);
export const one = (fs: Field[], n: number) => fs.find((f) => f.n === n);
export const all = (fs: Field[], n: number) => fs.filter((f) => f.n === n);

export interface DecodedMessage {
  method: string;
  payload: Uint8Array;
}

// WebcastPushFrame{5 headers[{1 key,2 value}], 7 payload_type, 8 payload}
export function parsePushFrame(frame: Uint8Array): { payloadType: string | null; headers: Record<string, string>; payload: Uint8Array | null } {
  const fs = decode(frame);
  const headers: Record<string, string> = {};
  for (const h of all(fs, 5)) {
    const hf = decode(h.v as Uint8Array);
    const k = str(one(hf, 1));
    const v = str(one(hf, 2));
    if (k) headers[k] = v ?? "";
  }
  return { payloadType: str(one(fs, 7)), headers, payload: bytes(one(fs, 8)) };
}

function maybeGunzip(b: Uint8Array): Uint8Array {
  if (b.length > 2 && b[0] === 0x1f && b[1] === 0x8b) {
    try {
      return new Uint8Array(gunzipSync(b));
    } catch {
      return b;
    }
  }
  return b;
}

// ProtoMessageFetchResult{1 messages[]{1 method, 2 payload}}
export function parseFetchResult(payload: Uint8Array): DecodedMessage[] {
  const fs = decode(maybeGunzip(payload));
  const msgs: DecodedMessage[] = [];
  for (const m of all(fs, 1)) {
    const mf = decode(m.v as Uint8Array);
    const method = str(one(mf, 1));
    const p = bytes(one(mf, 2));
    if (method && p) msgs.push({ method, payload: p });
  }
  return msgs;
}

// Kompletter Frame -> Liste der Message-Namen + dekodierte Battle-Felder
export function decodeFrame(frame: Uint8Array): { payloadType: string | null; messages: DecodedMessage[] } {
  const pf = parsePushFrame(frame);
  if (!pf.payload) return { payloadType: pf.payloadType, messages: [] };
  if (pf.payloadType && pf.payloadType !== "msg") return { payloadType: pf.payloadType, messages: [] };
  return { payloadType: pf.payloadType, messages: parseFetchResult(pf.payload) };
}

// WebcastLinkMicArmies{2 battle_id, 3 armies[{1 key user_id, 2 value{2 hostscore}}], 7 trigger_reason}
export function decodeArmies(p: Uint8Array) {
  const fs = decode(p);
  const scores: Record<string, number> = {};
  for (const a of all(fs, 3)) {
    const af = decode(a.v as Uint8Array);
    const key = num(one(af, 1));
    const val = bytes(one(af, 2));
    if (key != null && val) {
      const vf = decode(val);
      scores[String(key)] = num(one(vf, 2)) ?? 0;
    }
  }
  return { battleId: String(num(one(fs, 2)) ?? ""), scores, triggerReason: num(one(fs, 7)) };
}

// WebcastLinkMicBattle{2 battle_id, 3 battle_settings{2 start_time_ms,3 duration,5 status,10 end_time_ms}, 4 action, 5 battle_result[{1 key,2 value{2 result,3 score}}]}
export function decodeBattle(p: Uint8Array) {
  const fs = decode(p);
  const sb = bytes(one(fs, 3));
  let settings: Record<string, number | null> | null = null;
  if (sb) {
    const sf = decode(sb);
    settings = { startTimeMs: num(one(sf, 2)), durationS: num(one(sf, 3)), status: num(one(sf, 5)), endTimeMs: num(one(sf, 10)) };
  }
  const result: Record<string, { result: number | null; score: number | null }> = {};
  for (const r of all(fs, 5)) {
    const rf = decode(r.v as Uint8Array);
    const key = num(one(rf, 1));
    const val = bytes(one(rf, 2));
    if (key != null && val) {
      const vf = decode(val);
      result[String(key)] = { result: num(one(vf, 2)), score: num(one(vf, 3)) };
    }
  }
  return { battleId: String(num(one(fs, 2)) ?? ""), action: num(one(fs, 4)), settings, result };
}

export const BATTLE_ACTION: Record<number, string> = {
  0: "UNKNOWN", 1: "INVITE", 2: "REJECT", 3: "CANCEL", 4: "OPEN", 5: "FINISH", 6: "CUT_SHORT", 7: "ACCEPT",
  8: "QUIT_APPLY", 9: "DECLINE_QUIT", 10: "DECLINE_OFF_QUIT", 11: "LEAVE_LINKMIC",
};
