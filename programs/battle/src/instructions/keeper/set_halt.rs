//! Not-Aus je Markt (Keeper oder Admin), unabhängig vom Tick-Status.
use anchor_lang::prelude::*;

use crate::constants::*;
use crate::errors::BattleError;
use crate::state::{Config, Market};

#[derive(Accounts)]
pub struct SetHalt<'info> {
    pub authority: Signer<'info>,
    #[account(
        seeds = [CONFIG_SEED], bump = config.bump,
        constraint = config.keeper_authority == authority.key() || config.admin == authority.key() @ BattleError::NotAuthorized,
    )]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [MARKET_SEED, &market.battle_id.to_le_bytes()], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
}

pub(crate) fn handler(ctx: Context<SetHalt>, halted: bool) -> Result<()> {
    let m = &mut ctx.accounts.market;
    require!(m.status != MARKET_RESOLVED && m.status != MARKET_VOID, BattleError::MarketFinalized);
    m.halted = halted;
    Ok(())
}
