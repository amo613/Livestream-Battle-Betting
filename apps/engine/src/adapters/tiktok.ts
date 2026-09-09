// Adapter TikTok (Quelle "selfmade-poll"): unsignierte GETs gegen webcast.tiktok.com und www.tiktok.com.
// Einzige Datei, die TikTok-URLs kennt.
import { ProxyAgent, fetch as undiciFetch } from "undici";
import { env } from "@cbm/domain/env";
import * as metrics from "../oracle/metrics.ts";

export const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36";

// int64-IDs (battle_id, user_id, room_id) übersteigen 2^53 und würden bei JSON.parse Präzision verlieren.
// Zahlen mit >= 16 Ziffern außerhalb von Strings werden vor dem Parsen in Strings verwandelt.
export function quoteBigInts(text: string): string {
  let out = "";
  let i = 0;
  const n = text.length;
  let inStr = false;
  while (i < n) {
    const c = text[i];
    if (inStr) {
      out += c;
      if (c === "\\") {
        out += text[i + 1] ?? "";
        i += 2;
        continue;
      }
      if (c === '"') inStr = false;
      i++;
      continue;
    }
    if (c === '"') {
      inStr = true;
      out += c;
      i++;
      continue;
    }
    if (c! >= "0" && c! <= "9") {
      let j = i;
      while (j < n && text[j]! >= "0" && text[j]! <= "9") j++;
      const run = text.slice(i, j);
      const next = text[j];
      const isInt = next !== "." && next !== "e" && next !== "E";
      out += run.length >= 16 && isInt ? `"${run}"` : run;
      i = j;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

export interface FetchResult<T> {
  ok: boolean;
  status: number | string;
  data: T | null;
  ms: number;
  error?: string;
}

// Unsignierter GET gegen TikTok. Kein Cookie, kein msToken, kein X-Bogus/X-Gnarly.
export const TIKTOK_HEADERS = { "User-Agent": UA, Referer: "https://www.tiktok.com/", Accept: "application/json, text/plain, */*" };

/** Residential-Proxy nur für den Feed (TIKTOK_FEED_PROXY_URL); alle anderen Endpunkte gehen direkt. */
// ponytail: ein Proxy-Endpunkt; Upgrade-Pfad bei Sperre: mehrere URLs, Rotation je Request
const feedProxy = env.TIKTOK_FEED_PROXY_URL ? new ProxyAgent(env.TIKTOK_FEED_PROXY_URL) : null;

/** Metrik unter dem Endpunkt und, wenn eine Poll-Stufe gegeben ist, zusätzlich unter `endpoint@stufe` (PLAN.md §2 Schritt 3). */
const recordBoth = (endpoint: string, tier: string | undefined, ok: boolean, ms: number, status: number | string, err?: string) => {
  metrics.record(endpoint, ok, ms, status, err);
  if (tier) metrics.record(`${endpoint}@${tier}`, ok, ms, status, err);
};

export async function getJson<T = unknown>(endpoint: string, url: string, timeoutMs = 10000, headers: Record<string, string> = TIKTOK_HEADERS, viaProxy = false, tier?: string): Promise<FetchResult<T>> {
  const t0 = performance.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = viaProxy && feedProxy ? await undiciFetch(url, { headers, signal: ctrl.signal, dispatcher: feedProxy }) : await fetch(url, { headers, signal: ctrl.signal });
    const text = await res.text();
    const ms = Math.round(performance.now() - t0);
    if (!res.ok) {
      recordBoth(endpoint, tier, false, ms, res.status, `http_${res.status}`);
      return { ok: false, status: res.status, data: null, ms, error: `http_${res.status}` };
    }
    if (!text) {
      recordBoth(endpoint, tier, false, ms, res.status, "empty_body");
      return { ok: false, status: res.status, data: null, ms, error: "empty_body" };
    }
    let json: any;
    try {
      json = JSON.parse(quoteBigInts(text));
    } catch {
      recordBoth(endpoint, tier, false, ms, res.status, "bad_json");
      return { ok: false, status: res.status, data: null, ms, error: "bad_json" };
    }
    if (json && typeof json.status_code === "number" && json.status_code !== 0) {
      recordBoth(endpoint, tier, false, ms, `api_${json.status_code}`, `api_${json.status_code}`);
      return { ok: false, status: `api_${json.status_code}`, data: json, ms, error: `api_${json.status_code}` };
    }
    recordBoth(endpoint, tier, true, ms, res.status);
    return { ok: true, status: res.status, data: json as T, ms };
  } catch (e: any) {
    const ms = Math.round(performance.now() - t0);
    const kind = e?.name === "AbortError" ? "timeout" : e?.cause?.code || e?.code || e?.name || "net";
    recordBoth(endpoint, tier, false, ms, kind, kind);
    return { ok: false, status: kind, data: null, ms, error: kind };
  } finally {
    clearTimeout(timer);
  }
}

const WEBCAST = "https://webcast.tiktok.com/webcast";
const BASE = "aid=1988&app_name=tiktok_web&device_platform=web_pc&webcast_language=en";

export interface FeedRoom {
  id_str: string;
  user_count: number;
  status: number;
  title?: string;
  owner: { display_id: string; id_str: string; nickname: string };
  link_mic?: { linked_user_list?: any[]; battle_settings?: any };
  feed_room_labels?: { text?: { default_pattern?: string }; icon?: { uri?: string } }[];
  stream_url?: any;
}

export const feedUrl = (region: string, maxTime = 0, channelId = 86, reqFrom = "pc_web_suggested_host") =>
  `${WEBCAST}/feed/?${BASE}&channel_id=${channelId}&req_from=${reqFrom}&region=${region}&max_time=${maxTime}`;

/**
 * Discovery. TikTok beantwortet den Feed nur von Wohnanschluss-IPs (Rechenzentren: 403 oder leerer Body, gemessen
 * 05.09.2026 auf Railway EU/US und Webshare-Datacenter; Webshare Static Residential aus Railway: 8/8 Regionen ok).
 * Reihenfolge: TIKTOK_FEED_PROXY_URL (Residential-Proxy, Betrieb) → TIKTOK_FEED_RELAY_URL (Relay auf einem Gerät zu
 * Hause, Reserve) → direkt (lokaler Betrieb am Wohnanschluss).
 */
export async function feed(region: string, maxTime = 0, channelId = 86, reqFrom = "pc_web_suggested_host") {
  const r = feedProxy
    ? await getJson<any>("feed", feedUrl(region, maxTime, channelId, reqFrom), 15000, TIKTOK_HEADERS, true)
    : env.TIKTOK_FEED_RELAY_URL
      ? await getJson<any>("feed", `${env.TIKTOK_FEED_RELAY_URL.replace(/\/$/, "")}/feed?region=${region}&max_time=${maxTime}&channel_id=${channelId}&req_from=${reqFrom}`, 15000, { "x-relay-key": env.TIKTOK_RELAY_KEY ?? "" })
      : await getJson<any>("feed", feedUrl(region, maxTime, channelId, reqFrom));
  const rooms: FeedRoom[] = r.ok
    ? (r.data.data || []).filter((it: any) => it.type === 1 && it.data && typeof it.data === "object").map((it: any) => it.data)
    : [];
  return { ...r, rooms, nextMaxTime: r.ok ? (r.data.extra?.max_time as number | undefined) : undefined };
}

export async function roomInfo(roomId: string, tier?: string): Promise<FetchResult<any>> {
  const r = await getJson<any>("room_info", `${WEBCAST}/room/info/?${BASE}&room_id=${roomId}`, 10000, TIKTOK_HEADERS, false, tier);
  return r.ok ? { ...r, data: r.data.data } : r;
}

export async function battleInfo(roomId: string, tier?: string): Promise<FetchResult<any>> {
  const r = await getJson<any>("battle_info", `${WEBCAST}/battle/info/?${BASE}&room_id=${roomId}`, 10000, TIKTOK_HEADERS, false, tier);
  return r.ok ? { ...r, data: r.data.data } : r;
}

// Handle -> aktuelle room_id (unsigniert, www.tiktok.com)
export async function userRoom(uniqueId: string): Promise<FetchResult<{ roomId: string | null; status: number | null }>> {
  const r = await getJson<any>(
    "user_room",
    `https://www.tiktok.com/api-live/user/room/?aid=1988&uniqueId=${encodeURIComponent(uniqueId)}&sourceType=54`,
  );
  if (!r.ok) return r as any;
  const u = r.data?.data?.user;
  return { ...r, data: { roomId: u?.roomId ? String(u.roomId) : null, status: u?.status ?? null } };
}

export function isCoHostCandidate(room: FeedRoom): boolean {
  const linked = room.link_mic?.linked_user_list || [];
  const labels = room.feed_room_labels || [];
  const coHost = labels.some(
    (l) => /co-?host/i.test(l.text?.default_pattern || "") || /cohost/i.test(l.icon?.uri || ""),
  );
  return coHost || linked.length === 1;
}

export function flvUrl(streamUrl: any): string | null {
  const m = streamUrl?.flv_pull_url;
  if (m && typeof m === "object") {
    const keys = Object.keys(m);
    const pref = ["HD1", "SD1", "SD2", "FULL_HD1"].find((k) => m[k]) || keys[0];
    return pref ? m[pref] : null;
  }
  return streamUrl?.rtmp_pull_url || null;
}
