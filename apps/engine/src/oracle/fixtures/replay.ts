// Test-Helfer: Fixture-Zeilen (geschrumpfte Snapshots aus data/battles) als TikTok-Adapter-Antworten.
import { readFileSync } from "node:fs";
import type { FetchResult } from "../../adapters/tiktok.ts";

export interface Row {
  t: number;
  battleId: string;
  roomId: string;
  roomStatus: number | null;
  userCount: number | null;
  linkMic: any;
  battleInfo: any;
  roomInfoError?: string;
}

export const loadFixture = (name: string): Row[] =>
  readFileSync(new URL(`./${name}.jsonl`, import.meta.url), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));

const fail = (error: string): FetchResult<any> => ({ ok: false, status: error, data: null, ms: 1, error });

export const roomInfoOf = (r: Row): FetchResult<any> =>
  r.roomInfoError ? fail(r.roomInfoError) : { ok: true, status: 200, ms: 1, data: { status: r.roomStatus, user_count: r.userCount, link_mic: r.linkMic } };

export const battleInfoOf = (r: Row): FetchResult<any> => (r.battleInfo ? { ok: true, status: 200, ms: 1, data: r.battleInfo } : fail("api_4003110"));

export const hostOf = (r: Row): { userId: string; displayId: string } => {
  const rival = String(r.linkMic?.rival_anchor_id ?? "");
  const [uid, a] = Object.entries<any>(r.battleInfo.anchors_info).find(([u]) => u !== rival)!;
  return { userId: uid, displayId: a.user.display_id };
};
