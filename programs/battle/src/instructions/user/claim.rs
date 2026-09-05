//! Auszahlung nach Auflösung/Void. Permissionless: der Keeper crankt für alle, der Owner kann
//! jederzeit selbst. Zahlt aus dem collateral_vault (Abrechnung passierte in settle_market).
//! Schließt die Position; die Rent geht an den, der sie gezahlt hat (Owner oder Session-Key).
use anchor_lang::prelude::*;
use anchor_spl::token::{Token, TokenAccount};

use crate::constants::*;
use crate::errors::BattleError;
use crate::events::Claimed;
use crate::state::{Config, LpVault, Market, Position};
use crate::utils::math::{add_u64, sub_u64};
use crate::utils::transfer::usdc_from_vault;

#[derive(Accounts)]
pub struct Claim<'info> {
    pub cranker: Signer<'info>,
    /// CHECK: Positionsinhaber, bekommt die Auszahlung (owner_usdc).
    pub owner: UncheckedAccount<'info>,
    /// CHECK: hat die Rent der Position gezahlt und bekommt sie beim Schließen zurück.
    #[account(mut, address = position.rent_payer @ BattleError::NotAuthorized)]
    pub rent_payer: UncheckedAccount<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(seeds = [LP_VAULT_SEED], bump = lp_vault.bump)]
    pub lp_vault: Box<Account<'info, LpVault>>,
    #[account(mut, seeds = [MARKET_SEED, &market.battle_id.to_le_bytes()], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(
        mut,
        close = rent_payer,
        seeds = [POSITION_SEED, market.key().as_ref(), owner.key().as_ref()], bump = position.bump,
        constraint = position.owner == owner.key() @ BattleError::NotAuthorized,
    )]
    pub position: Box<Account<'info, Position>>,
    #[account(
        mut,
        constraint = owner_usdc.mint == config.usdc_mint @ BattleError::InvalidParam,
        constraint = owner_usdc.owner == owner.key() @ BattleError::NotAuthorized,
    )]
    pub owner_usdc: Box<Account<'info, TokenAccount>>,
    #[account(mut, address = lp_vault.collateral_vault @ BattleError::InvalidParam)]
    pub collateral_vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

pub(crate) fn handler(ctx: Context<Claim>) -> Result<()> {
    let market = &mut ctx.accounts.market;
    let pos = &ctx.accounts.position;
    let payout = match market.status {
        MARKET_RESOLVED => {
            if market.winner == WINNER_A {
                pos.shares_a
            } else {
                pos.shares_b
            }
        }
        MARKET_VOID => add_u64(pos.cost_basis_a, pos.cost_basis_b)?,
        _ => return err!(BattleError::MarketNotFinalized),
    };
    if payout > 0 {
        usdc_from_vault(
            &ctx.accounts.collateral_vault.to_account_info(),
            &ctx.accounts.owner_usdc.to_account_info(),
            &ctx.accounts.lp_vault.to_account_info(),
            ctx.accounts.lp_vault.bump,
            &ctx.accounts.token_program.to_account_info(),
            payout,
        )?;
        market.collateral_in = sub_u64(market.collateral_in, payout)?;
    }
    market.shares_out_a = market.shares_out_a.saturating_sub(pos.shares_a);
    market.shares_out_b = market.shares_out_b.saturating_sub(pos.shares_b);
    market.cost_basis_total = market.cost_basis_total.saturating_sub(pos.cost_basis_a).saturating_sub(pos.cost_basis_b);
    emit!(Claimed { market: market.key(), owner: ctx.accounts.owner.key(), payout, timestamp: Clock::get()?.unix_timestamp });
    Ok(())
}
