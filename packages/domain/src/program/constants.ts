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

/** Gebühren seit dem Creator-Split (PLAN §14, 09.09.2026): 1,2 % Basis + bis 2 % Rampe; je Gebühr 25 % Creator, 16,67 % Treasury, Rest LPs. */
export const CONFIG_PARAMS = {
  protocolFeeShareBps: 1_667,
  creatorFeeShareBps: 2_500,
  feeBaseBps: 120,
  feeRampBps: 200,
  eMaxBps: 4_000,
} as const;

/** Creator-Guthaben verfällt 180 Tage nach der letzten Gutschrift (constants.rs CREATOR_EXPIRY_S). */
export const CREATOR_EXPIRY_S = 180 * 86_400;

export const MARKET_L0_E6 = 1_000_000_000n; // 1.000 tUSDC Tiefe je Markt
