// Keeper: setzt Entscheidungen der Market-Engine in Chain-Transaktionen um (PLAN.md §5).
// Zwei Implementierungen: SolanaKeeper (Devnet) und NoopKeeper (Betrieb ohne Chain, Tests).
import type { MarketView } from "@cbm/domain/program/reader";
import type { BattleSummary, VoidReason } from "@cbm/domain/types";

/** Was der Spiegel von der Chain übernimmt (mirror.syncFromChain). */
export type ChainMarket = Pick<MarketView, "battleId" | "rA" | "rB" | "l" | "tickId" | "sharesOutA" | "sharesOutB" | "collateralIn" | "housePaid" | "costBasisTotal" | "status" | "halted">;

export type SettleResult = { kind: "resolved" | "voided"; signature: string | null };

export interface Keeper {
  /** On-Chain-Stand der Märkte in einem RPC-Aufruf, damit der Spiegel Trades und verlorene Ticks nachzieht. */
  fetchMarkets(battleIds: string[]): Promise<ChainMarket[]>;
  /** Markt anlegen; gibt die Market-Pubkey zurück. */
  openMarket(battle: BattleSummary, p0Bps: number, l0: bigint): Promise<string>;
  /** Auflösung. `voided`: Resolve war nicht auf die Chain zu bringen, der Markt wurde stattdessen gevoidet (Refund). */
  resolve(battleId: string, winner: "A" | "B", scoreA: number, scoreB: number, endMs: number): Promise<SettleResult>;
  /** Void mit Refund; Signatur, oder null, wenn der Markt schon abgeschlossen war. */
  voidMarket(battleId: string, reason: VoidReason): Promise<string | null>;
  /** Claims nach Auflösung in Batches auszahlen. */
  crankClaims(battleId: string): Promise<void>;
  /** Creator-Anteile eines abgeschlossenen Markts überweisen (PLAN §14). `skipped`: keine Anteile (kein Trade), nichts zu tun. */
  creditCreators(battleId: string): Promise<"credited" | "already" | "skipped">;
  /** Markt-Konten schließen (PLAN §14.7). `gone`: Konto existiert nicht mehr; `not_closable`: Positionen offen oder Anteile nicht gutgeschrieben. */
  closeMarkets(battleIds: string[]): Promise<Map<string, "closed" | "gone" | "not_closable" | "error">>;
  /** RPC-Zähler pro Key und Methode als Text (Health, Ops-Bot). */
  stats(): string;
  /** Beim Herunterfahren: laufende Auflösungen/Voids bis zu `timeoutMs` abwarten, damit Gewinner ausgezahlt statt erstattet werden. */
  drain(timeoutMs: number): Promise<void>;
}
