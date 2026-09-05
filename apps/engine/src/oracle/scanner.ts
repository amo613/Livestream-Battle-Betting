import { feed, isCoHostCandidate, roomInfo, type FeedRoom } from "../adapters/tiktok.ts";
import { rooms, startTracking } from "./tracker.ts";
import { logEvent } from "./log.ts";
import * as metrics from "./metrics.ts";

export const REGIONS = (process.env.REGIONS || "DE,US,PH,ID,BR,MX,TR,SA,EG,PK,VN,TH,IQ,MA,GB").split(",");
export const PAGES = Number(process.env.FEED_PAGES || 3);
export const SCAN_INTERVAL_MS = Number(process.env.SCAN_INTERVAL_MS || 60000);
export const MAX_TRACKED = Number(process.env.MAX_TRACKED || 50);

export const scanState = {
  runs: 0,
  lastRunAt: 0,
  lastDurationMs: 0,
  roomsSeen: 0,
  candidates: 0,
  qualified: 0,
  battlesFoundLastRun: 0,
  nextRunAt: 0,
  running: false,
};

async function mapLimit<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++;
        out[idx] = await fn(items[idx]!);
      }
    }),
  );
  return out;
}

async function scanRegion(region: string): Promise<FeedRoom[]> {
  const out: FeedRoom[] = [];
  let maxTime = 0;
  for (let p = 0; p < PAGES; p++) {
    const r = await feed(region, maxTime);
    if (!r.ok) break;
    out.push(...r.rooms);
    if (!r.nextMaxTime) break;
    maxTime = r.nextMaxTime;
  }
  return out;
}

export async function runScan() {
  if (scanState.running) return;
  scanState.running = true;
  const t0 = Date.now();
  try {
    const perRegion = await mapLimit(REGIONS, 5, scanRegion);
    const seen = new Map<string, FeedRoom>();
    for (const list of perRegion) for (const r of list) if (r?.id_str) seen.set(r.id_str, r);
    const candidates = [...seen.values()].filter(isCoHostCandidate).sort((a, b) => (b.user_count || 0) - (a.user_count || 0));
    scanState.roomsSeen = seen.size;
    scanState.candidates = candidates.length;

    let found = 0;
    let qualified = 0;
    const fresh = candidates.filter((c) => !rooms.has(c.id_str));
    await mapLimit(fresh, 6, async (c) => {
      if (rooms.size >= MAX_TRACKED || !c?.id_str || !c.owner?.id_str) return; // Feed-Einträge ohne Owner überspringen statt den Scan abzubrechen
      const ri = await roomInfo(c.id_str);
      if (!ri.ok) return;
      const lm = ri.data?.link_mic || {};
      const scores = lm.battle_scores || [];
      const running = scores.length >= 2 && lm.battle_settings?.finished !== 1;
      if (running) {
        found++;
        if (rooms.size < MAX_TRACKED) {
          qualified++;
          startTracking(c.id_str, c.owner.display_id, c.owner.id_str, c.user_count || 0);
        }
      }
    });
    scanState.battlesFoundLastRun = found;
    scanState.qualified += qualified;
    scanState.runs++;
    metrics.inc("scan_runs");
    logEvent("scan_done", {
      regions: REGIONS.length,
      roomsSeen: seen.size,
      candidates: candidates.length,
      newBattles: found,
      started: qualified,
      tracked: rooms.size,
      ms: Date.now() - t0,
    });
  } catch (e: any) {
    console.error("scan error", e?.message || e);
    metrics.inc("scan_exceptions");
  } finally {
    scanState.lastRunAt = t0;
    scanState.lastDurationMs = Date.now() - t0;
    scanState.nextRunAt = Date.now() + SCAN_INTERVAL_MS;
    scanState.running = false;
  }
}

export function startScanner() {
  void runScan();
  const timer = setInterval(runScan, SCAN_INTERVAL_MS);
  return () => clearInterval(timer);
}
