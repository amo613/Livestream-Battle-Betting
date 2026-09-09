//! Accounts (PLAN.md §5). Manuelle LEN-Blöcke mit Byte-Kommentar je Feld; Padding für spätere
//! Felder (Erweiterung ohne realloc, Regel aus DEPLOY.md).
use anchor_lang::prelude::*;

/// PDA [b"config"] — Autoritäten, Mint, Gebühren, Kurven-Defaults.
#[account]
pub struct Config {
    pub admin: Pubkey,               // 32
    pub pending_admin: Pubkey,       // 32
    pub keeper_authority: Pubkey,    // 32 — Hot-Key der Engine: open/tick/resolve/void
    pub usdc_mint: Pubkey,           // 32
    pub treasury_usdc: Pubkey,       // 32 — Protokoll-Anteil der Gebühren (ATA der Config-PDA)
    pub protocol_fee_share_bps: u16, // 2  — Anteil jeder Handelsgebühr an die Treasury, Rest LPs
    pub fee_base_bps: u16,           // 2  — 100 = 1 %
    pub fee_ramp_bps: u16,           // 2  — 300 = +3 % am Ende
    pub e_max_bps: u16,              // 2  — Haus-Exposure-Deckel je Markt relativ zu l0 (4000 = 40 %)
    pub default_curve_type: u8,      // 1  — 0 = CPMM (Phase 2: pm-AMM)
    pub paused: bool,                // 1
    pub bump: u8,                    // 1
    pub creator_fee_share_bps: u16,  // 2  — Anteil jeder Handelsgebühr an den Creator der gehandelten Seite (PLAN §14; aus dem Padding, 09.09.2026)
    pub _padding: [u8; 62],          // 62
}

impl Config {
    pub const LEN: usize = 8 + 32 * 5 + 2 * 4 + 1 + 1 + 1 + 2 + 62; // 243, byte-identisch
}

/// PDA [b"lp_vault"] — der eine Vault für alle Märkte. Buchwerte statt Token-Balances.
#[account]
pub struct LpVault {
    pub liquidity_vault: Pubkey,           // 32 — LP-Kapital (owned) — die Gegenseite
    pub collateral_vault: Pubkey,          // 32 — Σ Einsätze offener/aufgelöster Märkte
    pub fee_vault: Pubkey,                 // 32 — abholbare LP-Fees (Akkumulator je Anteil)
    pub owned_liquidity_usd: u64,          // 8
    pub total_locked_usd: u64,             // 8  — Σ e_max offener Märkte
    pub total_shares: u64,                 // 8
    pub fee_pool_usd: u64,                 // 8
    pub acc_fee_per_share: u128,           // 16
    pub lock_seconds: u32,                 // 4
    pub max_utilization_open_bps: u16,     // 2
    pub max_utilization_withdraw_bps: u16, // 2
    pub min_deposit_usd: u64,              // 8
    pub cum_fees_usd: u64,                 // 8  — Info
    pub cum_house_pnl: i64,                // 8  — Info: Σ Markt-Ergebnisse aus Sicht des Hauses
    pub bump: u8,                          // 1
    pub open_exposure_usd: u64,            // 8  — Σ exposure() offener Märkte (worst case); NAV = owned − das
    pub _padding: [u8; 32],                // 32
}

impl LpVault {
    pub const LEN: usize = 8 + 32 * 3 + 8 + 8 + 8 + 8 + 16 + 4 + 2 + 2 + 8 + 8 + 8 + 1 + 8 + 32; // 225, byte-identisch
}

/// PDA [b"lp_position", owner]
#[account]
pub struct LpPosition {
    pub owner: Pubkey,        // 32
    pub shares: u64,          // 8
    pub principal_usd: u64,   // 8
    pub fee_checkpoint: u128, // 16
    pub fees_claimed_usd: u64, // 8
    pub unlock_ts: i64,       // 8
    pub bump: u8,             // 1
    pub _padding: [u8; 31],   // 31
}

impl LpPosition {
    pub const LEN: usize = 8 + 32 + 8 + 8 + 16 + 8 + 8 + 1 + 31; // 120
}

/// PDA [b"market", battle_id LE] — ein Markt je TikTok-Battle.
#[account]
pub struct Market {
    pub battle_id: u64,        // 8
    pub creator_a: u64,        // 8  — TikTok user_id des Hosts (Seite A)
    pub creator_b: u64,        // 8  — Seite B
    pub status: u8,            // 1  — 0 Open, 1 Suspended, 2 Resolved, 3 Void
    pub curve_type: u8,        // 1  — 0 CPMM
    pub winner: u8,            // 1  — 0 keiner, 1 A, 2 B
    pub halted: bool,          // 1  — Admin/Keeper-Stopp unabhängig vom Tick-Status
    pub bump: u8,              // 1
    pub l0: u64,               // 8
    pub l: u64,                // 8  — L(τ)
    pub r_a: u128,             // 16
    pub r_b: u128,             // 16
    pub p_model_bps: u16,      // 2
    pub p_pool_bps: u16,       // 2  — Pool-Preis A nach dem letzten Tick/Trade
    pub tick_id: u64,          // 8
    pub tau_s: u32,            // 4
    pub duration_s: u32,       // 4
    pub start_ms: i64,         // 8
    pub end_ms: i64,           // 8
    pub shares_out_a: u64,     // 8
    pub shares_out_b: u64,     // 8
    pub collateral_in: u64,    // 8  — netto im collateral_vault für diesen Markt
    pub cost_basis_total: u64, // 8  — Σ position.cost_basis (Void-Refunds)
    pub e_max: u64,            // 8
    pub house_paid: u64,       // 8  — schon aus dem liquidity_vault gezogen (Verkäufe über collateral_in)
    pub score_a: u64,          // 8
    pub score_b: u64,          // 8
    pub opened_ts: i64,        // 8
    pub finalized_ts: i64,     // 8
    pub house_pnl: i64,        // 8
    pub void_reason: u8,       // 1
    pub creator_fees_a: u64,   // 8  — Creator-Anteil der Gebühren auf Seite A, liegt bis credit_creators im collateral_vault (PLAN §14)
    pub creator_fees_b: u64,   // 8
    pub creators_credited: bool, // 1 — credit_creators hat die Anteile überwiesen
    pub _padding: [u8; 46],    // 46
}

impl Market {
    pub const LEN: usize = 8 + 8 * 3 + 5 + 8 + 8 + 16 + 16 + 2 + 2 + 8 + 4 + 4 + 8 + 8 + 8 * 6 + 8 * 2 + 8 * 3 + 1 + 8 + 8 + 1 + 46; // 273, byte-identisch
}

/// PDA [b"creator", tiktok_user_id] — Gebührenbeteiligung eines Creators (PLAN §14). Adressiert über die TikTok-ID, damit
/// das Guthaben ohne Wallet ansammelt; `owner` setzt die Bio-Verifikation. Das USDC liegt im eigenen Token-Konto
/// [b"creator_vault", tiktok_user_id] mit dieser PDA als Authority.
#[account]
pub struct Creator {
    pub tiktok_user_id: u64,   // 8
    pub owner: Pubkey,         // 32 — Pubkey::default() = unverifiziert
    pub accrued: u64,          // 8  — Σ Gutschriften
    pub claimed: u64,          // 8  — Σ Abholungen
    pub swept: u64,            // 8  — Σ Verfall an die Treasury
    pub last_accrual_ts: i64,  // 8  — Start der 180-Tage-Frist
    pub bump: u8,              // 1
    pub vault_bump: u8,        // 1
    pub _padding: [u8; 30],    // 30
}

impl Creator {
    pub const LEN: usize = 8 + 8 + 32 + 8 + 8 + 8 + 8 + 1 + 1 + 30; // 112
}

/// PDA [b"position", market, owner]
#[account]
pub struct Position {
    pub owner: Pubkey,      // 32
    pub market: Pubkey,     // 32
    pub shares_a: u64,      // 8
    pub shares_b: u64,      // 8
    pub cost_basis_a: u64,  // 8  — netto eingezahlt auf A abzüglich anteilig verkaufter Kosten
    pub bump: u8,           // 1
    pub cost_basis_b: u64,  // 8  — dito für B (aus dem Padding; eine gemeinsame Basis erstattete bei
    //                              Void 0, wenn eine Seite komplett verkauft war, Befund 04.09.2026)
    pub rent_payer: Pubkey, // 32 — wer die Rent gezahlt hat (Owner oder Session-Key); Claim schließt dorthin
    pub _padding: [u8; 24], // 24
}

impl Position {
    pub const LEN: usize = 8 + 32 + 32 + 8 + 8 + 8 + 1 + 8 + 32 + 24; // 161 (05.09.2026: +rent_payer; Positionen leben nur bis zum Claim)
}

/// PDA [b"session", owner, session_key] — Browser-Key, der buy/sell ohne Popup signiert.
/// Der Owner delegiert per SPL-approve sein tUSDC-Konto an diese PDA (Client-seitig im selben Tx).
#[account]
pub struct Session {
    pub owner: Pubkey,       // 32
    pub session_key: Pubkey, // 32
    pub expires_ts: i64,     // 8
    pub max_spend_usd: u64,  // 8
    pub spent_usd: u64,      // 8
    pub bump: u8,            // 1
    pub _padding: [u8; 32],  // 32
}

impl Session {
    pub const LEN: usize = 8 + 32 + 32 + 8 + 8 + 8 + 1 + 32; // 129
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug)]
pub struct LpVaultParams {
    pub lock_seconds: u32,
    pub max_utilization_open_bps: u16,
    pub max_utilization_withdraw_bps: u16,
    pub min_deposit_usd: u64,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug)]
pub struct OpenMarketParams {
    pub battle_id: u64,
    pub creator_a: u64,
    pub creator_b: u64,
    pub p0_bps: u16,
    pub l0: u64,
    pub duration_s: u32,
    pub start_ms: i64,
    pub tau_s: u32,
}

/// Payload eines Oracle-Ticks, den der Keeper per `post_tick` postet (Übergangspfad, siehe SignedTick).
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug)]
pub struct TickPayload {
    pub score_a: u64,
    pub score_b: u64,
    pub tau_s: u32,
    pub p_model_bps: u16,
    pub tick_id: u64,
}

/// Vom Keeper signierter Oracle-Tick, den der Nutzer mit buy_with_tick/sell_with_tick mitbringt (PLAN.md §13).
/// Borsh-Bytes (46) sind Teil der signierten Nachricht; Reihenfolge und Typen sind Vertrag mit `signed-tick.ts`.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug)]
pub struct SignedTick {
    pub battle_id: u64,
    pub tick_id: u64,
    /// Unix-Sekunden, wann die Engine signiert hat (Frische-Fenster TICK_MAX_AGE_S)
    pub issued_ts: i64,
    pub tau_s: u32,
    pub score_a: u64,
    pub score_b: u64,
    pub p_model_bps: u16,
}

impl SignedTick {
    pub const LEN: usize = 8 + 8 + 8 + 4 + 8 + 8 + 2; // 46

    pub fn as_payload(&self) -> TickPayload {
        TickPayload { score_a: self.score_a, score_b: self.score_b, tau_s: self.tau_s, p_model_bps: self.p_model_bps, tick_id: self.tick_id }
    }
}
