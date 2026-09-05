// Konstanten des Programms für Client-Komponenten (kein @anchor-lang/core-Import hier).
// IDL/Typen kommen aus `anchor build` (npm run battle:sync-idl).
import idl from './idl.json' with { type: 'json' };

export const BATTLE_IDL = idl;
export const BATTLE_PROGRAM_ADDRESS: string = (idl as { address: string }).address;

export const MARKET_STATUS = { OPEN: 0, SUSPENDED: 1, RESOLVED: 2, VOID: 3 } as const;
export const SIDE = { A: 1, B: 2 } as const;
export const WINNER = { NONE: 0, A: 1, B: 2 } as const;
export const VOID_REASON_CODE = { draw: 1, cut_short: 2, room_offline: 3, no_result: 4, data_gap: 5, non_1v1: 6, unreachable: 7 } as const;

export const USD = 1_000_000n;
export const fromE6 = (v: bigint | number | string): number => Number(v) / 1_000_000;
export const toE6 = (usd: number): bigint => BigInt(Math.round(usd * 1_000_000));

/** Devnet-Defaults (PLAN.md §3.4, §5). */
export const VAULT_PARAMS = {
  lockSeconds: 300,
  maxUtilizationOpenBps: 7_000,
  maxUtilizationWithdrawBps: 8_500,
  minDepositUsd: 10_000_000n, // 10 tUSDC
} as const;

export const CONFIG_PARAMS = {
  protocolFeeShareBps: 2_000, // 20 % der Handelsgebühren an die Treasury, 80 % an LPs
  feeBaseBps: 100,
  feeRampBps: 300,
  eMaxBps: 4_000,
} as const;

export const MARKET_L0_E6 = 1_000_000_000n; // 1.000 tUSDC Tiefe je Markt
