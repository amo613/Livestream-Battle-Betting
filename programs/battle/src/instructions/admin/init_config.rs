use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, TokenAccount};

use crate::constants::*;
use crate::errors::BattleError;
use crate::events::ConfigInitialized;
use crate::state::Config;

#[derive(Accounts)]
pub struct InitConfig<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = Config::LEN, seeds = [CONFIG_SEED], bump)]
    pub config: Box<Account<'info, Config>>,
    pub usdc_mint: Box<Account<'info, Mint>>,
    /// Treasury = ATA der Config-PDA, nie eine Nutzer-Wallet (Gotcha 2040 aus Stock-Comparison).
    #[account(constraint = treasury_usdc.mint == usdc_mint.key() @ BattleError::InvalidParam)]
    pub treasury_usdc: Box<Account<'info, TokenAccount>>,
    pub system_program: Program<'info, System>,
}

pub(crate) fn handler(ctx: Context<InitConfig>, protocol_fee_share_bps: u16, fee_base_bps: u16, fee_ramp_bps: u16, e_max_bps: u16) -> Result<()> {
    require!(protocol_fee_share_bps <= 10_000, BattleError::InvalidParam);
    require!(fee_base_bps <= MAX_FEE_BPS && fee_ramp_bps <= MAX_FEE_BPS, BattleError::InvalidParam);
    require!(e_max_bps > 0 && e_max_bps <= 10_000, BattleError::InvalidParam);
    let c = &mut ctx.accounts.config;
    c.admin = ctx.accounts.admin.key();
    c.pending_admin = Pubkey::default();
    c.keeper_authority = ctx.accounts.admin.key();
    c.usdc_mint = ctx.accounts.usdc_mint.key();
    c.treasury_usdc = ctx.accounts.treasury_usdc.key();
    c.protocol_fee_share_bps = protocol_fee_share_bps;
    c.fee_base_bps = fee_base_bps;
    c.fee_ramp_bps = fee_ramp_bps;
    c.e_max_bps = e_max_bps;
    c.default_curve_type = CURVE_CPMM;
    c.paused = false;
    c.bump = ctx.bumps.config;
    emit!(ConfigInitialized { admin: c.admin, usdc_mint: c.usdc_mint, timestamp: Clock::get()?.unix_timestamp });
    Ok(())
}
