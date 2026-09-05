use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, Token, TokenAccount};

use crate::constants::*;
use crate::errors::BattleError;
use crate::events::LpVaultInitialized;
use crate::state::{Config, LpVault, LpVaultParams};
use crate::utils::vault::validate_vault_params;

// Mehrere Token-Account-Inits in einer Ix sprengen den 4-KB-Stack ⇒ alles geboxt.
#[derive(Accounts)]
pub struct InitLpVault<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ BattleError::NotAuthorized)]
    pub config: Box<Account<'info, Config>>,
    #[account(init, payer = admin, space = LpVault::LEN, seeds = [LP_VAULT_SEED], bump)]
    pub lp_vault: Box<Account<'info, LpVault>>,
    #[account(address = config.usdc_mint @ BattleError::InvalidParam)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    #[account(init, payer = admin, seeds = [LIQUIDITY_VAULT_SEED], bump, token::mint = usdc_mint, token::authority = lp_vault)]
    pub liquidity_vault: Box<Account<'info, TokenAccount>>,
    #[account(init, payer = admin, seeds = [COLLATERAL_VAULT_SEED], bump, token::mint = usdc_mint, token::authority = lp_vault)]
    pub collateral_vault: Box<Account<'info, TokenAccount>>,
    #[account(init, payer = admin, seeds = [FEE_VAULT_SEED], bump, token::mint = usdc_mint, token::authority = lp_vault)]
    pub fee_vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

pub(crate) fn handler(ctx: Context<InitLpVault>, params: LpVaultParams) -> Result<()> {
    validate_vault_params(&params)?;
    let v = &mut ctx.accounts.lp_vault;
    v.liquidity_vault = ctx.accounts.liquidity_vault.key();
    v.collateral_vault = ctx.accounts.collateral_vault.key();
    v.fee_vault = ctx.accounts.fee_vault.key();
    v.lock_seconds = params.lock_seconds;
    v.max_utilization_open_bps = params.max_utilization_open_bps;
    v.max_utilization_withdraw_bps = params.max_utilization_withdraw_bps;
    v.min_deposit_usd = params.min_deposit_usd;
    v.bump = ctx.bumps.lp_vault;
    emit!(LpVaultInitialized { lp_vault: v.key(), timestamp: Clock::get()?.unix_timestamp });
    Ok(())
}
