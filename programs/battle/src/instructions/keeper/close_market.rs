//! Markt-Konto schließen (PLAN §14.7): abgeschlossen, alle Positionen abgeholt, Creator-Anteile gutgeschrieben oder 0.
//! Das Konto hält dann kein Geld mehr und niemand braucht es (Historie in DB und Events). Rent-Pfand zurück an den Keeper.
use anchor_lang::prelude::*;

use crate::constants::*;
use crate::errors::BattleError;
use crate::events::MarketClosed;
use crate::state::{Config, Market};

#[derive(Accounts)]
pub struct CloseMarket<'info> {
    #[account(mut)]
    pub keeper: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, constraint = config.keeper_authority == keeper.key() @ BattleError::NotAuthorized)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, close = keeper, seeds = [MARKET_SEED, &market.battle_id.to_le_bytes()], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
}

pub(crate) fn handler(ctx: Context<CloseMarket>) -> Result<()> {
    let m = &ctx.accounts.market;
    require!(m.status == MARKET_RESOLVED || m.status == MARKET_VOID, BattleError::MarketNotClosable);
    // kein Geld mehr im Markt: alle Positionen abgeholt (Claim setzt shares/cost_basis/collateral auf 0)
    require!(m.shares_out_a == 0 && m.shares_out_b == 0 && m.cost_basis_total == 0 && m.collateral_in == 0, BattleError::MarketNotClosable);
    require!(m.creators_credited || m.creator_fees_a + m.creator_fees_b == 0, BattleError::MarketNotClosable);
    emit!(MarketClosed { market: m.key(), battle_id: m.battle_id, timestamp: Clock::get()?.unix_timestamp });
    Ok(())
}
