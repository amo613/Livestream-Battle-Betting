//! Void (Keeper): alle Positionen bekommen ihre Kostenbasis zurück (PLAN.md §1 Void-Regeln).
use anchor_lang::prelude::*;
use anchor_spl::token::{Token, TokenAccount};

use crate::constants::*;
use crate::errors::BattleError;
use crate::events::MarketVoided;
use crate::instructions::keeper::settle_market;
use crate::state::{Config, LpVault, Market};

#[derive(Accounts)]
pub struct VoidMarket<'info> {
    pub keeper: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, constraint = config.keeper_authority == keeper.key() @ BattleError::NotAuthorized)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [LP_VAULT_SEED], bump = lp_vault.bump)]
    pub lp_vault: Box<Account<'info, LpVault>>,
    #[account(mut, seeds = [MARKET_SEED, &market.battle_id.to_le_bytes()], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(mut, address = lp_vault.liquidity_vault @ BattleError::InvalidParam)]
    pub liquidity_vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, address = lp_vault.collateral_vault @ BattleError::InvalidParam)]
    pub collateral_vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

pub(crate) fn handler(ctx: Context<VoidMarket>, reason: u8) -> Result<()> {
    let vault_info = ctx.accounts.lp_vault.to_account_info();
    let token_program = ctx.accounts.token_program.to_account_info();
    let market = &mut ctx.accounts.market;
    let vault = &mut ctx.accounts.lp_vault;
    let obligation = market.cost_basis_total;
    settle_market(market, vault, obligation, &ctx.accounts.liquidity_vault, &ctx.accounts.collateral_vault, &vault_info, &token_program)?;
    market.status = MARKET_VOID;
    market.void_reason = reason;
    market.tau_s = 0;
    emit!(MarketVoided { market: market.key(), reason, refund_total: obligation, house_pnl: market.house_pnl, timestamp: market.finalized_ts });
    Ok(())
}
