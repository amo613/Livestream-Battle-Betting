// Server-Reads für Portfolio, Vault, Leaderboard. Positionen und Vault kommen von der Chain (Quelle der
// Wahrheit für Guthaben), Historie und Leaderboard aus dem Read-Model (trades), Snapshots aus der DB.
import { PublicKey } from '@solana/web3.js';
import { fetchLpPosition, fetchVault } from '@cbm/domain/program/reader';
import { marketsByPubkeys, tradesOf, tradesOnFinalizedMarkets, vaultSnapshotsSince } from '@cbm/db/queries/web';
import { realizedByMarket, type RealizedMarket, type RealizedTrade } from '@cbm/domain/rules/realized';
import type { LeaderboardResponse, PortfolioResponse, VaultResponse } from './api-types.ts';
import { readHoldings } from './positions.ts';
import { getProgram } from './program.ts';

export const readPortfolio = async (_userId: string, addresses: string[]): Promise<PortfolioResponse> => {
  const positions = await readHoldings(addresses);
  const rows = addresses.length ? await tradesOf(addresses) : [];
  const dbMarkets = await marketsByPubkeys([...new Set(rows.map((r) => r.market))]);
  const battleOf = new Map(dbMarkets.map((m) => [m.pubkey, m.battleId]));
  const trades = rows.map((r) => ({
    signature: r.sig,
    battleId: battleOf.get(r.market) ?? r.market,
    side: r.side as 'A' | 'B',
    kind: r.kind as 'buy' | 'sell' | 'claim',
    sharesE6: r.shares.toString(),
    collateralE6: r.collateral.toString(),
    priceBps: r.price,
    t: r.t,
  }));
  const marketOf = new Map(dbMarkets.map((m) => [m.pubkey, { status: m.status, winner: m.winner } as RealizedMarket]));
  const realizedMap = realizedByMarket(rows as RealizedTrade[], (m) => marketOf.get(m));
  const realized = [...realizedMap].map(([market, pnl]) => ({ battleId: battleOf.get(market) ?? market, pnlE6: pnl.toString() }));
  const totalRealizedE6 = [...realizedMap.values()].reduce((a, b) => a + b, 0n).toString();
  return { positions, trades, realized, totalRealizedE6 };
};

export const readVault = async (address: string | null): Promise<VaultResponse> => {
  const program = getProgram();
  const [vault, position, snapshots] = await Promise.all([
    fetchVault(program),
    address ? fetchLpPosition(program, new PublicKey(address)) : Promise.resolve(null),
    vaultSnapshotsSince(Date.now() - 7 * 86_400_000),
  ]);
  let apr7d: number | null = null;
  const first = snapshots[0];
  const last = snapshots[snapshots.length - 1];
  if (first && last && last.t - first.t >= 86_400_000 && first.navPerShare > 0n) {
    const growth = Number(last.navPerShare) / Number(first.navPerShare) - 1;
    apr7d = (growth * 365 * 86_400_000) / (last.t - first.t) * 100;
  }
  return {
    vault: vault
      ? {
          ownedLiquidityE6: vault.ownedLiquidity.toString(),
          totalLockedE6: vault.totalLocked.toString(),
          totalSharesE6: vault.totalShares.toString(),
          feePoolE6: vault.feePool.toString(),
          accFeePerShare: vault.accFeePerShare.toString(),
          openExposureE6: vault.openExposure.toString(),
          minDepositE6: vault.minDepositUsd.toString(),
          lockSeconds: vault.lockSeconds,
          maxUtilizationWithdrawBps: vault.maxUtilizationWithdrawBps,
        }
      : null,
    position: position
      ? {
          sharesE6: position.shares.toString(),
          principalE6: position.principal.toString(),
          feeCheckpoint: position.feeCheckpoint.toString(),
          feesClaimedE6: position.feesClaimed.toString(),
          unlockTs: position.unlockTs,
        }
      : null,
    apr7d,
    snapshots: snapshots.map((s) => ({ t: s.t, navPerShareE6: s.navPerShare.toString() })),
  };
};

/** Rangliste nach realisiertem P&L je Wallet, dieselbe Regel wie im Portfolio (nur abgeschlossen und ausgezahlt). */
const ranking = async () => {
  const rows = await tradesOnFinalizedMarkets();
  const byUser = new Map<string, typeof rows>();
  for (const r of rows) byUser.set(r.user, [...(byUser.get(r.user) ?? []), r]);
  return [...byUser]
    .map(([user, ts]) => {
      const realized = realizedByMarket(ts as RealizedTrade[], (m) => {
        const t = ts.find((x) => x.market === m)!;
        return { status: t.status, winner: t.winner } as RealizedMarket;
      });
      return { user, realized: [...realized.values()].reduce((a, b) => a + b, 0n), tradeCount: ts.length, marketCount: realized.size };
    })
    .sort((a, b) => (b.realized > a.realized ? 1 : b.realized < a.realized ? -1 : 0));
};

/** Rang und realisiertes P&L des Nutzers für die Nav-Kacheln (Trades-Read-Model, kein Chain-Read). */
export const readNavStats = async (addresses: string[]): Promise<{ rank: number; realizedE6: string } | null> => {
  if (!addresses.length) return null;
  const rows = await ranking();
  const i = rows.findIndex((r) => addresses.includes(r.user));
  return i < 0 ? null : { rank: i + 1, realizedE6: rows[i]!.realized.toString() };
};

export const readLeaderboard = async (): Promise<LeaderboardResponse> => {
  const rows = (await ranking()).slice(0, 50);
  return {
    rows: rows.map((r, i) => ({ rank: i + 1, address: r.user, realizedPnlE6: r.realized.toString(), trades: r.tradeCount, battles: r.marketCount })),
  };
};
