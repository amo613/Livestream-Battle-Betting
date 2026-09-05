//! LP-Einzahlung: Anteile zum aktuellen Anteilspreis, offene Fees vorher auszahlen, Sperre neu.
use anchor_lang::prelude::*;
use anchor_spl::token::{Token, TokenAccount};

use crate::constants::*;
use crate::errors::BattleError;
use crate::events::LpDeposited;
use crate::state::{Config, LpPosition, LpVault};
use crate::utils::math::{add_u64, mul_div_floor, sub_u64};
use crate::utils::transfer::{usdc_from_user, usdc_from_vault};
use crate::utils::vault::{nav, nav_per_share_e6, pending_lp_fees};

#[derive(Accounts)]
pub struct DepositLp<'info> {
    #[account(mut)]
    pub depositor: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, constraint = !config.paused @ BattleError::Paused)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [LP_VAULT_SEED], bump = lp_vault.bump)]
    pub lp_vault: Box<Account<'info, LpVault>>,
    #[account(init_if_needed, payer = depositor, space = LpPosition::LEN, seeds = [LP_POSITION_SEED, depositor.key().as_ref()], bump)]
    pub lp_position: Box<Account<'info, LpPosition>>,
    #[account(mut, address = lp_vault.liquidity_vault @ BattleError::InvalidParam)]
    pub liquidity_vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, address = lp_vault.fee_vault @ BattleError::InvalidParam)]
    pub fee_vault: Box<Account<'info, TokenAccount>>,
    #[account(
        mut,
        constraint = depositor_usdc.mint == config.usdc_mint @ BattleError::InvalidParam,
        constraint = depositor_usdc.owner == depositor.key() @ BattleError::NotAuthorized,
    )]
    pub depositor_usdc: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

pub(crate) fn handler(ctx: Context<DepositLp>, amount: u64, min_shares_out: u64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let vault = &mut ctx.accounts.lp_vault;
    let pos = &mut ctx.accounts.lp_position;

    require!(amount >= vault.min_deposit_usd, BattleError::DepositTooSmall);
    if vault.total_shares == 0 {
        require!(amount >= FIRST_DEPOSIT_MIN_USD, BattleError::DepositTooSmall);
    }
    let n = nav(vault);
    require!(n > 0 || vault.total_shares == 0, BattleError::VaultInsolvent);

    if pos.owner == Pubkey::default() {
        pos.owner = ctx.accounts.depositor.key();
        pos.bump = ctx.bumps.lp_position;
    } else {
        require!(pos.owner == ctx.accounts.depositor.key(), BattleError::NotAuthorized);
        let pending = pending_lp_fees(vault, pos.shares, pos.fee_checkpoint)?;
        if pending > 0 {
            usdc_from_vault(
                &ctx.accounts.fee_vault.to_account_info(),
                &ctx.accounts.depositor_usdc.to_account_info(),
                &vault.to_account_info(),
                vault.bump,
                &ctx.accounts.token_program.to_account_info(),
                pending,
            )?;
            vault.fee_pool_usd = sub_u64(vault.fee_pool_usd, pending)?;
            pos.fees_claimed_usd = pos.fees_claimed_usd.saturating_add(pending);
        }
    }
    pos.fee_checkpoint = vault.acc_fee_per_share;

    let shares = if vault.total_shares == 0 { amount } else { mul_div_floor(amount, vault.total_shares as u128, n as u128)? };
    require!(shares > 0 && shares >= min_shares_out, BattleError::SharesBelowMinimum);

    usdc_from_user(
        &ctx.accounts.depositor_usdc.to_account_info(),
        &ctx.accounts.liquidity_vault.to_account_info(),
        &ctx.accounts.depositor.to_account_info(),
        &ctx.accounts.token_program.to_account_info(),
        amount,
    )?;
    vault.owned_liquidity_usd = add_u64(vault.owned_liquidity_usd, amount)?;
    vault.total_shares = add_u64(vault.total_shares, shares)?;
    pos.shares = add_u64(pos.shares, shares)?;
    pos.principal_usd = add_u64(pos.principal_usd, amount)?;
    pos.unlock_ts = now.checked_add(vault.lock_seconds as i64).ok_or(BattleError::MathOverflow)?;

    emit!(LpDeposited {
        depositor: ctx.accounts.depositor.key(),
        amount,
        shares,
        nav_per_share_e6: nav_per_share_e6(vault)?,
        unlock_ts: pos.unlock_ts,
        timestamp: now,
    });
    Ok(())
}
