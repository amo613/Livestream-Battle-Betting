//! Abholbare LP-Fees, jederzeit, auch während der Sperre.
use anchor_lang::prelude::*;
use anchor_spl::token::{Token, TokenAccount};

use crate::constants::*;
use crate::errors::BattleError;
use crate::events::LpFeesClaimed;
use crate::state::{Config, LpPosition, LpVault};
use crate::utils::math::sub_u64;
use crate::utils::transfer::usdc_from_vault;
use crate::utils::vault::pending_lp_fees;

#[derive(Accounts)]
pub struct ClaimLpFees<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, constraint = !config.paused @ BattleError::Paused)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [LP_VAULT_SEED], bump = lp_vault.bump)]
    pub lp_vault: Box<Account<'info, LpVault>>,
    #[account(mut, seeds = [LP_POSITION_SEED, owner.key().as_ref()], bump = lp_position.bump, has_one = owner @ BattleError::NotAuthorized)]
    pub lp_position: Box<Account<'info, LpPosition>>,
    #[account(mut, address = lp_vault.fee_vault @ BattleError::InvalidParam)]
    pub fee_vault: Box<Account<'info, TokenAccount>>,
    #[account(
        mut,
        constraint = owner_usdc.mint == config.usdc_mint @ BattleError::InvalidParam,
        constraint = owner_usdc.owner == owner.key() @ BattleError::NotAuthorized,
    )]
    pub owner_usdc: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

pub(crate) fn handler(ctx: Context<ClaimLpFees>) -> Result<()> {
    let vault = &mut ctx.accounts.lp_vault;
    let pos = &mut ctx.accounts.lp_position;
    let pending = pending_lp_fees(vault, pos.shares, pos.fee_checkpoint)?;
    require!(pending > 0, BattleError::NothingToClaim);
    usdc_from_vault(
        &ctx.accounts.fee_vault.to_account_info(),
        &ctx.accounts.owner_usdc.to_account_info(),
        &vault.to_account_info(),
        vault.bump,
        &ctx.accounts.token_program.to_account_info(),
        pending,
    )?;
    vault.fee_pool_usd = sub_u64(vault.fee_pool_usd, pending)?;
    pos.fee_checkpoint = vault.acc_fee_per_share;
    pos.fees_claimed_usd = pos.fees_claimed_usd.saturating_add(pending);
    emit!(LpFeesClaimed { owner: ctx.accounts.owner.key(), amount: pending, timestamp: Clock::get()?.unix_timestamp });
    Ok(())
}
