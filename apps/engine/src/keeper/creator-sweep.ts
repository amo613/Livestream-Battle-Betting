// Verfall-Job (PLAN §15.1) als reiner Ablauf mit injizierten Abhängigkeiten, damit er ohne Chain testbar ist:
// Konten lesen, Kontostände holen, Regel anwenden, fällige in Bündeln senden, zählen.
import { expiredCreators } from "./rules.ts";

export interface CreatorSweepDeps {
  fetchAccounts: () => Promise<{ tiktokUserId: bigint; lastAccrualTs: number }[]>;
  fetchBalances: (ids: bigint[]) => Promise<Map<bigint, bigint>>;
  sweep: (ids: bigint[]) => Promise<{ swept: bigint[]; failed: { tiktokUserId: bigint; error: string }[]; signatures: string[] }>;
  nowS: () => number;
}

export interface CreatorSweepResult {
  checked: number;
  due: bigint[];
  swept: bigint[];
  failed: { tiktokUserId: bigint; error: string }[];
  signatures: string[];
}

export const runCreatorSweep = async (d: CreatorSweepDeps): Promise<CreatorSweepResult> => {
  const accounts = await d.fetchAccounts();
  if (!accounts.length) return { checked: 0, due: [], swept: [], failed: [], signatures: [] };
  const balances = await d.fetchBalances(accounts.map((c) => c.tiktokUserId));
  const due = expiredCreators(accounts, balances, d.nowS()).map((c) => c.tiktokUserId);
  if (!due.length) return { checked: accounts.length, due, swept: [], failed: [], signatures: [] };
  const r = await d.sweep(due);
  return { checked: accounts.length, due, swept: r.swept, failed: r.failed, signatures: r.signatures };
};

/** Millisekunden bis zur nächsten vollen Stunde `hourUtc` (Tageslauf um 03:00 UTC, Ruhezeit). */
export const msUntilUtcHour = (nowMs: number, hourUtc: number): number => {
  const d = new Date(nowMs);
  const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hourUtc, 0, 0, 0);
  return next > nowMs ? next - nowMs : next + 86_400_000 - nowMs;
};
