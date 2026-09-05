//! LP-Auszahlung: nach der Sperre, bis zum freien Kapital, unter dem Withdraw-Gate. Fees mit aus.
use anchor_lang::prelude::*;
use anchor_spl::token::{Token, TokenAccount};

use crate::constants::*;
use crate::errors::BattleError;
use crate::events::LpWithdrawn;
use crate::state::{Config, LpPosition, LpVault};
use crate::utils::math::{bps_ceil, mul_div_floor, sub_u64};
use crate::utils::transfer::usdc_from_vault;
use crate::utils::vault::{nav, nav_per_share_e6, pending_lp_fees};

#[derive(Accounts)]
pub struct WithdrawLp<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, constraint = !config.paused @ BattleError::Paused)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [LP_VAULT_SEED], bump = lp_vault.bump)]
    pub lp_vault: Box<Account<'info, LpVault>>,
    #[account(mut, seeds = [LP_POSITION_SEED, owner.key().as_ref()], bump = lp_position.bump, has_one = owner @ BattleError::NotAuthorized)]
    pub lp_position: Box<Account<'info, LpPosition>>,
    #[account(mut, address = lp_vault.liquidity_vault @ BattleError::InvalidParam)]
    pub liquidity_vault: Box<Account<'info, TokenAccount>>,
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

pub(crate) fn handler(ctx: Context<WithdrawLp>, shares: u64, min_amount_out: u64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let vault = &mut ctx.accounts.lp_vault;
    let pos = &mut ctx.accounts.lp_position;

    require!(now >= pos.unlock_ts, BattleError::LpLocked);
    require!(shares > 0 && shares <= pos.shares, BattleError::InsufficientShares);
    let n = nav(vault);
    require!(n > 0, BattleError::VaultInsolvent);

    let fees = pending_lp_fees(vault, pos.shares, pos.fee_checkpoint)?;
    if fees > 0 {
        usdc_from_vault(
            &ctx.accounts.fee_vault.to_account_info(),
            &ctx.accounts.owner_usdc.to_account_info(),
            &vault.to_account_info(),
            vault.bump,
            &ctx.accounts.token_program.to_account_info(),
            fees,
        )?;
        vault.fee_pool_usd = sub_u64(vault.fee_pool_usd, fees)?;
        pos.fees_claimed_usd = pos.fees_claimed_usd.saturating_add(fees);
    }
    pos.fee_checkpoint = vault.acc_fee_per_share;

    let gross = mul_div_floor(shares, n as u128, vault.total_shares as u128)?;
    let fee = bps_ceil(gross, WITHDRAW_FEE_BPS)?;
    let payout = sub_u64(gross, fee)?;
    require!(payout >= min_amount_out, BattleError::PayoutBelowMinimum);

    let free = vault.owned_liquidity_usd.saturating_sub(vault.total_locked_usd);
    require!(payout <= free, BattleError::InsufficientFreeLiquidity);
    let owned_after = sub_u64(vault.owned_liquidity_usd, payout)?;
    require!(
        (vault.total_locked_usd as u128) * BPS <= (owned_after as u128) * (vault.max_utilization_withdraw_bps as u128),
        BattleError::InsufficientFreeLiquidity
    );

    usdc_from_vault(
        &ctx.accounts.liquidity_vault.to_account_info(),
        &ctx.accounts.owner_usdc.to_account_info(),
        &vault.to_account_info(),
        vault.bump,
        &ctx.accounts.token_program.to_account_info(),
        payout,
    )?;
    let principal_out = mul_div_floor(pos.principal_usd, shares as u128, pos.shares as u128)?;
    vault.owned_liquidity_usd = owned_after;
    vault.total_shares = sub_u64(vault.total_shares, shares)?;
    pos.shares = sub_u64(pos.shares, shares)?;
    pos.principal_usd = sub_u64(pos.principal_usd, principal_out)?;

    emit!(LpWithdrawn {
        owner: ctx.accounts.owner.key(),
        shares,
        payout,
        fees_claimed: fees,
        nav_per_share_e6: nav_per_share_e6(vault)?,
        timestamp: now,
    });
    Ok(())
}
