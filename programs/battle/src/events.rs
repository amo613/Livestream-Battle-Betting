use anchor_lang::prelude::*;

#[event]
pub struct ConfigInitialized {
    pub admin: Pubkey,
    pub usdc_mint: Pubkey,
    pub timestamp: i64,
}

#[event]
pub struct LpVaultInitialized {
    pub lp_vault: Pubkey,
    pub timestamp: i64,
}

#[event]
pub struct LpDeposited {
    pub depositor: Pubkey,
    pub amount: u64,
    pub shares: u64,
    pub nav_per_share_e6: u64,
    pub unlock_ts: i64,
    pub timestamp: i64,
}

#[event]
pub struct LpWithdrawn {
    pub owner: Pubkey,
    pub shares: u64,
    pub payout: u64,
    pub fees_claimed: u64,
    pub nav_per_share_e6: u64,
    pub timestamp: i64,
}

#[event]
pub struct LpFeesClaimed {
    pub owner: Pubkey,
    pub amount: u64,
    pub timestamp: i64,
}

#[event]
pub struct MarketOpened {
    pub market: Pubkey,
    pub battle_id: u64,
    pub creator_a: u64,
    pub creator_b: u64,
    pub p0_bps: u16,
    pub l0: u64,
    pub e_max: u64,
    pub timestamp: i64,
}

#[event]
pub struct TickPosted {
    pub market: Pubkey,
    pub tick_id: u64,
    pub tau_s: u32,
    pub score_a: u64,
    pub score_b: u64,
    pub p_model_bps: u16,
    pub p_pool_bps: u16,
    pub l: u64,
    pub status: u8,
    pub timestamp: i64,
}

#[event]
pub struct Traded {
    pub market: Pubkey,
    pub owner: Pubkey,
    pub side: u8,
    /// 0 = buy, 1 = sell
    pub kind: u8,
    pub shares: u64,
    pub gross: u64,
    pub fee: u64,
    pub price_bps: u16,
    pub tick_id: u64,
    pub timestamp: i64,
    /// Anteil der Gebühr für den Creator der gehandelten Seite (PLAN §14)
    pub creator_fee: u64,
}

#[event]
pub struct MarketResolved {
    pub market: Pubkey,
    pub winner: u8,
    pub score_a: u64,
    pub score_b: u64,
    pub obligation: u64,
    pub house_pnl: i64,
    pub timestamp: i64,
}

#[event]
pub struct MarketVoided {
    pub market: Pubkey,
    pub reason: u8,
    pub refund_total: u64,
    pub house_pnl: i64,
    pub timestamp: i64,
}

#[event]
pub struct Claimed {
    pub market: Pubkey,
    pub owner: Pubkey,
    pub payout: u64,
    pub timestamp: i64,
}

#[event]
pub struct SessionCreated {
    pub owner: Pubkey,
    pub session_key: Pubkey,
    pub expires_ts: i64,
    pub max_spend_usd: u64,
    pub timestamp: i64,
}

#[event]
pub struct CreatorCredited {
    pub market: Pubkey,
    pub creator_id: u64,
    pub side: u8,
    pub amount: u64,
    pub timestamp: i64,
}

#[event]
pub struct CreatorOwnerSet {
    pub creator_id: u64,
    pub owner: Pubkey,
    pub timestamp: i64,
}

#[event]
pub struct CreatorClaimed {
    pub creator_id: u64,
    pub owner: Pubkey,
    pub amount: u64,
    pub timestamp: i64,
}

#[event]
pub struct CreatorSwept {
    pub creator_id: u64,
    pub amount: u64,
    pub timestamp: i64,
}

#[event]
pub struct MarketClosed {
    pub market: Pubkey,
    pub battle_id: u64,
    pub timestamp: i64,
}
