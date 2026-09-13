// Programm-Events einer bestätigten Transaktion ins Read-Model (trades) schreiben. Die EINZIGE Stelle
// dafür: die Web-App ruft sie nach jeder Nutzer-Transaktion, der Keeper nach jedem Claim-Crank.
// Wer sendet, schreibt. Sonst fehlen Refunds und Auszahlungen im Portfolio (Befund 04.09.2026).
import type { Connection } from '@solana/web3.js';
import { BATTLE_PROGRAM_ID, parseBattleEvents, type BattleEvent } from '@cbm/domain/program/client';
import { VOID_REASON_CODE } from '@cbm/domain/program/constants';
import { insertEventOnce, markMarketSettled } from './queries/engine.ts';
import { insertTrades, marketsByPubkeys, type TradeRow } from './queries/web.ts';

const str = (v: unknown) => String(v);
const CREATOR_EVENTS = new Set(['creatorCredited', 'creatorOwnerSet', 'creatorClaimed', 'creatorSwept', 'marketClosed']);
/** Event-Daten (BN, Pubkey) als Strings, damit sie in jsonb passen. */
const serializable = (d: Record<string, unknown>) => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v == null || typeof v === 'number' || typeof v === 'boolean' ? v : str(v)]));

/**
 * Reine Abbildung Events → Zeilen. `collateral` ist immer das, was beim Nutzer passiert ist:
 * Kauf = gezahlt (gross, inkl. Gebühr), Verkauf = erhalten (gross − fee), Claim = Auszahlung.
 * Claims ohne Auszahlung (Verliererseite) erzeugen keine Zeile.
 */
export const rowsFromEvents = (events: BattleEvent[], signature: string, t: number, winnerOf: (market: string) => 'A' | 'B' | null): TradeRow[] => {
  const rows: TradeRow[] = [];
  const sig = () => (rows.length ? `${signature}:${rows.length + 1}` : signature);
  for (const e of events) {
    const d = e.data;
    if (e.name === 'traded') {
      const kind = Number(d.kind) === 0 ? 'buy' : 'sell';
      const gross = BigInt(str(d.gross));
      const fee = BigInt(str(d.fee));
      rows.push({
        sig: sig(),
        market: str(d.market),
        user: str(d.owner),
        side: Number(d.side) === 1 ? 'A' : 'B',
        kind,
        shares: BigInt(str(d.shares)),
        collateral: kind === 'buy' ? gross : gross - fee,
        price: Number(d.priceBps),
        tickId: Number(str(d.tickId)),
        t,
        creatorFee: BigInt(str(d.creatorFee ?? 0)),
      });
    } else if (e.name === 'claimed') {
      const payout = BigInt(str(d.payout));
      if (payout === 0n) continue;
      const market = str(d.market);
      rows.push({ sig: sig(), market, user: str(d.owner), side: winnerOf(market) ?? 'A', kind: 'claim', shares: payout, collateral: payout, price: 10_000, tickId: 0, t });
    }
  }
  return rows;
};

export interface Settlement {
  market: string;
  status: 'resolved' | 'void';
  winner: 'A' | 'B' | null;
  voidReason: string | null;
}

const VOID_REASON_NAME = new Map<number, string>(Object.entries(VOID_REASON_CODE).map(([name, code]) => [code, name]));

/** Abschlüsse aus den Events: Sieger (1 = A, 2 = B) bzw. Void-Grund (Code → Name, unbekannt ⇒ null). */
export const settlementsFromEvents = (events: BattleEvent[]): Settlement[] => {
  const out: Settlement[] = [];
  for (const { name, data: d } of events) {
    if (name === 'marketResolved') out.push({ market: str(d.market), status: 'resolved', winner: Number(d.winner) === 1 ? 'A' : 'B', voidReason: null });
    else if (name === 'marketVoided') out.push({ market: str(d.market), status: 'void', winner: null, voidReason: VOID_REASON_NAME.get(Number(d.reason)) ?? null });
  }
  return out;
};

/** Märkte (Pubkeys), die eine Transaktion durch Trade oder Claim berührt hat. */
export const touchedMarkets = (events: BattleEvent[]): string[] => [
  ...new Set(events.filter((e) => e.name === 'traded' || e.name === 'claimed').map((e) => str(e.data.market))),
];

export const recordTradesFromChain = async (connection: Connection, signature: string): Promise<{ rows: TradeRow[]; touched: string[] }> => {
  const tx = await connection.getTransaction(signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 });
  const logs = tx?.meta?.logMessages ?? [];
  if (!logs.some((l) => l.includes(BATTLE_PROGRAM_ID.toBase58()))) return { rows: [], touched: [] };
  const t = (tx?.blockTime ?? Math.floor(Date.now() / 1000)) * 1000;
  const events = parseBattleEvents(logs);
  const touched = touchedMarkets(events);
  const winners = new Map<string, 'A' | 'B' | null>();
  if (events.some((e) => e.name === 'claimed')) {
    for (const m of await marketsByPubkeys(touched).catch(() => [])) winners.set(m.pubkey, (m.winner as 'A' | 'B' | null) ?? null);
  }
  const rows = rowsFromEvents(events, signature, t, (market) => winners.get(market) ?? null);
  // Creator-Beteiligung (PLAN §14): Gutschriften, Besitzerwechsel, Abholungen und Verfall als Ereignisse (Historie im Besitzer-Panel)
  for (const e of events) {
    if (!CREATOR_EVENTS.has(e.name)) continue;
    await insertEventOnce(e.name, null, { ...serializable(e.data), signature }, t).catch((err: unknown) => console.error(`[ingest] ${e.name}: ${err instanceof Error ? err.message : err}`));
  }
  // Abschluss laut Chain in die Markt-Zeile: gilt für jeden Sender (Service, Keeper-Sweep nach Neustart, Skript)
  for (const s of settlementsFromEvents(events)) {
    await markMarketSettled(s.market, s, t).catch((err: unknown) => console.error(`[ingest] ${s.status} ${s.market.slice(0, 8)}…: ${err instanceof Error ? err.message : err}`));
  }
  // Die Tx ist bestätigt; scheitert nur das Read-Model, bekommt der Aufrufer trotzdem Zeilen und berührte Märkte
  await insertTrades(rows).catch((e: unknown) => console.error(`[ingest] ${signature.slice(0, 12)}…: ${e instanceof Error ? e.message : e}`));
  return { rows, touched };
};
