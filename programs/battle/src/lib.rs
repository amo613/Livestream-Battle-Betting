//! Creator Battle Markets `battle` — modell-verankerter virtueller CPMM je TikTok-Battle mit
//! abnehmender Tiefe, LP-Vault als Gegenpartei, Session-Keys für Trades ohne Popup (PLAN.md §3, §5).
//! Konventionen wie Solana-Stock-Comparison: eine Datei je Instruktion, manuelle LEN-Blöcke,
//! checked-Math, require!-Guards, Events mit timestamp.
use anchor_lang::prelude::*;

declare_id!("GTaeCsKK4YUYvUngrBuDjReAPhe1Kp9hAS71iYH8v4CB");

pub mod constants;
pub mod errors;
pub mod events;
pub mod instructions;
pub mod state;
pub mod utils;

// Glob-Re-Exports sind Pflicht: #[program] erwartet die von #[derive(Accounts)] generierten
// `__client_accounts_*`-Module am Crate-Root. Handler sind pub(crate).
pub use instructions::admin::init_config::*;
pub use instructions::admin::init_lp_vault::*;
pub use instructions::admin::update_config::*;
pub use instructions::admin::set_creator_owner::*;
pub use instructions::admin::sweep_creator::*;
pub use instructions::keeper::close_market::*;
pub use instructions::keeper::credit_creators::*;
pub use instructions::user::claim_creator::*;
pub use instructions::keeper::open_market::*;
pub use instructions::keeper::post_tick::*;
pub use instructions::keeper::resolve::*;
pub use instructions::keeper::set_halt::*;
pub use instructions::keeper::void_market::*;
pub use instructions::lp::claim_lp_fees::*;
pub use instructions::lp::deposit_lp::*;
pub use instructions::lp::withdraw_lp::*;
pub use instructions::user::buy::*;
pub use instructions::user::buy_with_tick::*;
pub use instructions::user::claim::*;
pub use instructions::user::create_session::*;
pub use instructions::user::revoke_session::*;
pub use instructions::user::sell::*;
pub use instructions::user::sell_with_tick::*;
use state::{LpVaultParams, OpenMarketParams, SignedTick, TickPayload};

#[program]
pub mod battle {
    use super::*;

    // ---- Admin -----------------------------------------------------------
    pub fn init_config(ctx: Context<InitConfig>, protocol_fee_share_bps: u16, fee_base_bps: u16, fee_ramp_bps: u16, e_max_bps: u16) -> Result<()> {
        instructions::admin::init_config::handler(ctx, protocol_fee_share_bps, fee_base_bps, fee_ramp_bps, e_max_bps)
    }

    pub fn init_lp_vault(ctx: Context<InitLpVault>, params: LpVaultParams) -> Result<()> {
        instructions::admin::init_lp_vault::handler(ctx, params)
    }

    pub fn update_config(
        ctx: Context<UpdateConfig>,
        keeper_authority: Option<Pubkey>,
        treasury_usdc: Option<Pubkey>,
        paused: Option<bool>,
        fee_base_bps: Option<u16>,
        fee_ramp_bps: Option<u16>,
        e_max_bps: Option<u16>,
        protocol_fee_share_bps: Option<u16>,
        creator_fee_share_bps: Option<u16>,
    ) -> Result<()> {
        instructions::admin::update_config::handler(ctx, keeper_authority, treasury_usdc, paused, fee_base_bps, fee_ramp_bps, e_max_bps, protocol_fee_share_bps, creator_fee_share_bps)
    }

    // ---- LP --------------------------------------------------------------
    pub fn deposit_lp(ctx: Context<DepositLp>, amount: u64, min_shares_out: u64) -> Result<()> {
        instructions::lp::deposit_lp::handler(ctx, amount, min_shares_out)
    }

    pub fn withdraw_lp(ctx: Context<WithdrawLp>, shares: u64, min_amount_out: u64) -> Result<()> {
        instructions::lp::withdraw_lp::handler(ctx, shares, min_amount_out)
    }

    pub fn claim_lp_fees(ctx: Context<ClaimLpFees>) -> Result<()> {
        instructions::lp::claim_lp_fees::handler(ctx)
    }

    // ---- Keeper ----------------------------------------------------------
    pub fn open_market(ctx: Context<OpenMarket>, params: OpenMarketParams) -> Result<()> {
        instructions::keeper::open_market::handler(ctx, params)
    }

    pub fn post_tick(ctx: Context<PostTick>, payload: TickPayload) -> Result<()> {
        instructions::keeper::post_tick::handler(ctx, payload)
    }

    pub fn set_halt(ctx: Context<SetHalt>, halted: bool) -> Result<()> {
        instructions::keeper::set_halt::handler(ctx, halted)
    }

    pub fn resolve(ctx: Context<Resolve>, winner: u8, score_a: u64, score_b: u64, end_ms: i64) -> Result<()> {
        instructions::keeper::resolve::handler(ctx, winner, score_a, score_b, end_ms)
    }

    pub fn void_market(ctx: Context<VoidMarket>, reason: u8) -> Result<()> {
        instructions::keeper::void_market::handler(ctx, reason)
    }

    // ---- User ------------------------------------------------------------
    pub fn buy(ctx: Context<Buy>, side: u8, gross: u64, min_shares_out: u64, tick_id: u64) -> Result<()> {
        instructions::user::buy::handler(ctx, side, gross, min_shares_out, tick_id)
    }

    pub fn sell(ctx: Context<Sell>, side: u8, shares: u64, min_amount_out: u64, tick_id: u64) -> Result<()> {
        instructions::user::sell::handler(ctx, side, shares, min_amount_out, tick_id)
    }

    /// Kauf mit signiertem Oracle-Tick (PLAN.md §13); Ed25519-Instruction über die Tick-Bytes direkt davor.
    pub fn buy_with_tick(ctx: Context<BuyWithTick>, side: u8, gross: u64, min_shares_out: u64, tick: SignedTick) -> Result<()> {
        instructions::user::buy_with_tick::handler(ctx, side, gross, min_shares_out, tick)
    }

    pub fn sell_with_tick(ctx: Context<SellWithTick>, side: u8, shares: u64, min_amount_out: u64, tick: SignedTick) -> Result<()> {
        instructions::user::sell_with_tick::handler(ctx, side, shares, min_amount_out, tick)
    }

    // ---- Creator-Beteiligung (PLAN §14) ------------------------------------
    /// Nach Resolve/Void: Creator-Anteile des Markts in die Creator-Konten überweisen (Keeper, idempotent).
    pub fn credit_creators(ctx: Context<CreditCreators>) -> Result<()> {
        instructions::keeper::credit_creators::handler(ctx)
    }

    /// Nach der Bio-Verifikation: Besitzer-Wallet eines Creators setzen (Keeper; überschreiben nur Admin).
    pub fn set_creator_owner(ctx: Context<SetCreatorOwner>, tiktok_user_id: u64, owner: Pubkey) -> Result<()> {
        instructions::admin::set_creator_owner::handler(ctx, tiktok_user_id, owner)
    }

    /// Besitzer holt das Guthaben seines Creator-Kontos ab.
    pub fn claim_creator(ctx: Context<ClaimCreator>, tiktok_user_id: u64) -> Result<()> {
        instructions::user::claim_creator::handler(ctx, tiktok_user_id)
    }

    /// Verfall: 180 Tage nach der letzten Gutschrift geht der Rest an die Treasury (Admin oder Keeper).
    pub fn sweep_creator(ctx: Context<SweepCreator>, tiktok_user_id: u64) -> Result<()> {
        instructions::admin::sweep_creator::handler(ctx, tiktok_user_id)
    }

    /// Markt-Konto schließen, Rent-Pfand an den Keeper (PLAN §14.7): abgeschlossen, abgeholt, gutgeschrieben.
    pub fn close_market(ctx: Context<CloseMarket>) -> Result<()> {
        instructions::keeper::close_market::handler(ctx)
    }

    pub fn claim(ctx: Context<Claim>) -> Result<()> {
        instructions::user::claim::handler(ctx)
    }

    pub fn create_session(ctx: Context<CreateSession>, expires_ts: i64, max_spend_usd: u64) -> Result<()> {
        instructions::user::create_session::handler(ctx, expires_ts, max_spend_usd)
    }

    pub fn revoke_session(ctx: Context<RevokeSession>) -> Result<()> {
        instructions::user::revoke_session::handler(ctx)
    }
}
