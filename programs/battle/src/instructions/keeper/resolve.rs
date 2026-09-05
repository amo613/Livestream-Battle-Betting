//! Auflösung (Keeper): Gewinner aus TikToks battle_result. Gewinner-Anteile zahlen 1:1.
use anchor_lang::prelude::*;
use anchor_spl::token::{Token, TokenAccount};

use crate::constants::*;
use crate::errors::BattleError;
use crate::events::MarketResolved;
use crate::instructions::keeper::settle_market;
use crate::state::{Config, LpVault, Market};

#[derive(Accounts)]
pub struct Resolve<'info> {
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

pub(crate) fn handler(ctx: Context<Resolve>, winner: u8, score_a: u64, score_b: u64, end_ms: i64) -> Result<()> {
    require!(winner == WINNER_A || winner == WINNER_B, BattleError::InvalidWinner);
    // Vertrauensgrenze zum Oracle: Gewinner muss zum Score passen, Unentschieden ist ein Void, kein Resolve.
    require!(score_a != score_b && ((winner == WINNER_A) == (score_a > score_b)), BattleError::InvalidWinner);
    let vault_info = ctx.accounts.lp_vault.to_account_info();
    let token_program = ctx.accounts.token_program.to_account_info();
    let market = &mut ctx.accounts.market;
    let vault = &mut ctx.accounts.lp_vault;
    let obligation = if winner == WINNER_A { market.shares_out_a } else { market.shares_out_b };
    settle_market(market, vault, obligation, &ctx.accounts.liquidity_vault, &ctx.accounts.collateral_vault, &vault_info, &token_program)?;
    market.status = MARKET_RESOLVED;
    market.winner = winner;
    market.score_a = score_a;
    market.score_b = score_b;
    market.end_ms = end_ms;
    market.tau_s = 0;
    emit!(MarketResolved {
        market: market.key(),
        winner,
        score_a,
        score_b,
        obligation,
        house_pnl: market.house_pnl,
        timestamp: market.finalized_ts,
    });
    Ok(())
}
