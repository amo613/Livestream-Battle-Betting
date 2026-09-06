// Server-Reads für Bestand und Abholbares: Position-Konten + Marktstatus von der Chain (Key 3).
// Battle-Seite (beim Öffnen), Portfolio und die Antwort nach jeder Transaktion gehen hier durch.
import { PublicKey } from '@solana/web3.js';
import { marketPda } from '@cbm/domain/program/client';
import { fetchPosition, fetchPositions } from '@cbm/domain/program/reader';
import type { PortfolioPosition } from './api-types.ts';
import { positionRows, type ChainMarketStatus } from './holdings.ts';
import { getProgram } from './program.ts';
import { getDevnetConnection } from './solana.ts';

const statusOf = (m: { battleId: { toString(): string }; status: number; winner: number; finalizedTs?: { toNumber(): number } | number } | null): ChainMarketStatus | null =>
  m ? { battleId: m.battleId.toString(), status: m.status, winner: m.winner, finalizedMs: m.finalizedTs ? Number(m.finalizedTs) * 1000 || null : null } : null;

/** Bestand eines Nutzers (alle Wallets) in EINEM Markt; [] wenn nie gehandelt oder nach Claim geschlossen. */
export const readHoldingsForMarket = async (market: PublicKey, addresses: string[]): Promise<PortfolioPosition[]> => {
  const program = getProgram();
  const [m, positions] = await Promise.all([
    program.account.market.fetchNullable(market),
    Promise.all(addresses.map((a) => fetchPosition(program, market, new PublicKey(a)))),
  ]);
  const status = statusOf(m);
  if (!status) return [];
  return positions.flatMap((p) => (p ? positionRows(p, status) : []));
};

export const readHoldingsForBattle = (battleId: bigint, addresses: string[]) => readHoldingsForMarket(marketPda(battleId), addresses);

/** Alle Positionen eines Nutzers über alle Märkte (Portfolio): ein getProgramAccounts je Wallet, ein Batch-Read für die Märkte. */
export const readHoldings = async (addresses: string[]): Promise<PortfolioPosition[]> => {
  const program = getProgram();
  const connection = getDevnetConnection();
  const positions = (await Promise.all(addresses.map((a) => fetchPositions(connection, program, { owner: new PublicKey(a) })))).flat();
  if (!positions.length) return [];
  const marketKeys = [...new Set(positions.map((p) => p.market))];
  const markets = await program.account.market.fetchMultiple(marketKeys.map((k) => new PublicKey(k)));
  const statusByMarket = new Map(marketKeys.map((k, i) => [k, statusOf(markets[i] ?? null)]));
  return positions.flatMap((p) => {
    const status = statusByMarket.get(p.market);
    return status ? positionRows(p, status) : [];
  });
};
