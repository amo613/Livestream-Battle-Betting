//! Seeds, Skalen und Grenzwerte (PLAN.md §3, §5). Spiegel: packages/domain/src/pricing/cpmm.ts.

pub const CONFIG_SEED: &[u8] = b"config";
pub const LP_VAULT_SEED: &[u8] = b"lp_vault";
pub const LIQUIDITY_VAULT_SEED: &[u8] = b"vault_liquidity";
pub const COLLATERAL_VAULT_SEED: &[u8] = b"vault_collateral";
pub const FEE_VAULT_SEED: &[u8] = b"vault_fees";
pub const LP_POSITION_SEED: &[u8] = b"lp_position";
pub const MARKET_SEED: &[u8] = b"market";
pub const POSITION_SEED: &[u8] = b"position";
pub const SESSION_SEED: &[u8] = b"session";
pub const CREATOR_SEED: &[u8] = b"creator";
pub const CREATOR_VAULT_SEED: &[u8] = b"creator_vault";

pub const BPS: u128 = 10_000;
/// Fee-Akkumulator je Anteil (wie Stock-Comparison E8).
pub const FEE_ACC_SCALE: u128 = 1_000_000_000_000;
/// Erst-Deposit-Schwelle gegen First-Depositor-Inflation.
pub const FIRST_DEPOSIT_MIN_USD: u64 = 100_000_000;
pub const WITHDRAW_FEE_BPS: u16 = 10;
pub const MAX_UTILIZATION_CAP_BPS: u16 = 9_000;
pub const MAX_LOCK_SECONDS: u32 = 30 * 24 * 3_600;
pub const MAX_FEE_BPS: u16 = 1_000;

/// Kurve (PLAN §3.2)
pub const MAX_TRADE_OF_L_BPS: u128 = 1_000; // 10 % der Tiefe je Trade
pub const SUSPEND_TAU_S: u32 = 8;
/// Signierter Tick (PLAN.md §13): höchstens so alt, wenn die Trade-Transaktion landet; kleine Uhrabweichung nach vorn erlaubt.
pub const TICK_MAX_AGE_S: i64 = 5;
pub const TICK_MAX_SKEW_S: i64 = 2;
/// Domain-Präfix der signierten Tick-Nachricht, damit die Keeper-Signatur nichts anderes bedeuten kann.
pub const TICK_DOMAIN: &[u8; 8] = b"CBMTICK1";
pub const MODEL_ONLY_TAU_S: u32 = 15;
pub const W0_BPS: u128 = 5_000;
pub const P_MIN_BPS: u128 = 100;
pub const P_MAX_BPS: u128 = 9_900;
pub const L_FLOOR_DIV: u128 = 10;
pub const MAX_DURATION_S: u32 = 3_600;
pub const MAX_SESSION_SECONDS: i64 = 7 * 24 * 3_600;
/// Creator-Guthaben verfällt 180 Tage nach der letzten Gutschrift an die Treasury (PLAN §14, für alle Creator).
pub const CREATOR_EXPIRY_S: i64 = 180 * 86_400;

pub const CURVE_CPMM: u8 = 0;

pub const MARKET_OPEN: u8 = 0;
pub const MARKET_SUSPENDED: u8 = 1;
pub const MARKET_RESOLVED: u8 = 2;
pub const MARKET_VOID: u8 = 3;

pub const SIDE_A: u8 = 1;
pub const SIDE_B: u8 = 2;

pub const WINNER_NONE: u8 = 0;
pub const WINNER_A: u8 = 1;
pub const WINNER_B: u8 = 2;
