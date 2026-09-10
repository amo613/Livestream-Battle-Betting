pub mod close_market;
pub mod credit_creators;
pub mod open_market;
pub mod post_tick;
pub mod resolve;
pub mod set_halt;
pub mod void_market;

use anchor_lang::prelude::*;
use anchor_spl::token::TokenAccount;

use crate::constants::*;
use crate::errors::BattleError;
use crate::state::{LpVault, Market};
use crate::utils::math::{add_i64, add_u64, sub_u64};
use crate::utils::transfer::usdc_from_vault;
use crate::utils::vault::exposure;

/// Gemeinsame Abrechnung von resolve/void: `obligation` bleibt für Claims im collateral_vault,
/// Fehlbetrag kommt aus dem liquidity_vault (Hausverlust), Überschuss geht dorthin (Hausgewinn).
/// Danach gibt es für Claims nur noch den collateral_vault.
pub(crate) fn settle_market<'info>(
    market: &mut Market,
    vault: &mut LpVault,
    obligation: u64,
    liquidity_vault: &Account<'info, TokenAccount>,
    collateral_vault: &Account<'info, TokenAccount>,
    lp_vault_info: &AccountInfo<'info>,
    token_program: &AccountInfo<'info>,
) -> Result<()> {
    require!(market.status != MARKET_RESOLVED && market.status != MARKET_VOID, BattleError::MarketFinalized);
    // Der Markt ist ab jetzt kein offenes Risiko mehr: seine Exposure verlässt den NAV-Abzug.
    vault.open_exposure_usd = vault.open_exposure_usd.saturating_sub(exposure(market));
    if obligation > market.collateral_in {
        let draw = sub_u64(obligation, market.collateral_in)?;
        usdc_from_vault(
            &liquidity_vault.to_account_info(),
            &collateral_vault.to_account_info(),
            lp_vault_info,
            vault.bump,
            token_program,
            draw,
        )?;
        vault.owned_liquidity_usd = sub_u64(vault.owned_liquidity_usd, draw)?;
        market.house_pnl = add_i64(market.house_pnl, -(draw as i64))?;
    } else {
        let surplus = sub_u64(market.collateral_in, obligation)?;
        usdc_from_vault(
            &collateral_vault.to_account_info(),
            &liquidity_vault.to_account_info(),
            lp_vault_info,
            vault.bump,
            token_program,
            surplus,
        )?;
        vault.owned_liquidity_usd = add_u64(vault.owned_liquidity_usd, surplus)?;
        market.house_pnl = add_i64(market.house_pnl, surplus as i64)?;
    }
    market.collateral_in = obligation;
    vault.total_locked_usd = sub_u64(vault.total_locked_usd, market.e_max)?;
    vault.cum_house_pnl = vault.cum_house_pnl.saturating_add(market.house_pnl);
    market.finalized_ts = Clock::get()?.unix_timestamp;
    Ok(())
}
