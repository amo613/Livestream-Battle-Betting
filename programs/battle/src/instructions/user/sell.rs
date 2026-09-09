//! Verkauf von Anteilen zurück in den Pool (Early Exit). Übersteigt der Erlös das Collateral
//! des Markts, zahlt der liquidity_vault die Differenz (Hausverlust wird vorzeitig realisiert).
use anchor_lang::prelude::*;
use anchor_spl::token::{Token, TokenAccount};

use crate::constants::*;
use crate::errors::BattleError;
use crate::events::Traded;
use crate::instructions::user::{authorize, current_fee_bps, require_tradable};
use crate::state::{Config, LpVault, Market, Position, Session};
use crate::utils::curve::{price_a_bps, sell as curve_sell};
use crate::utils::math::{add_i64, add_u64, bps_ceil, mul_div_floor, sub_u64};
use crate::utils::transfer::usdc_from_vault;
use crate::utils::vault::{exposure, pay_fee, track_exposure, FeeSinks};

#[derive(Accounts)]
pub struct Sell<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    /// CHECK: Positionsinhaber (Signer oder Session-Owner); erhält die Auszahlung auf owner_usdc.
    pub owner: UncheckedAccount<'info>,
    #[account(mut, seeds = [SESSION_SEED, owner.key().as_ref(), authority.key().as_ref()], bump = session.bump)]
    pub session: Option<Box<Account<'info, Session>>>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [LP_VAULT_SEED], bump = lp_vault.bump)]
    pub lp_vault: Box<Account<'info, LpVault>>,
    #[account(mut, seeds = [MARKET_SEED, &market.battle_id.to_le_bytes()], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(
        mut,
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
    #[account(mut, address = lp_vault.liquidity_vault @ BattleError::InvalidParam)]
    pub liquidity_vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, address = lp_vault.fee_vault @ BattleError::InvalidParam)]
    pub fee_vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, address = config.treasury_usdc @ BattleError::InvalidParam)]
    pub treasury_usdc: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

pub(crate) fn handler(ctx: Context<Sell>, side: u8, shares: u64, min_amount_out: u64, tick_id: u64) -> Result<()> {
    execute(ctx.accounts, side, shares, min_amount_out, tick_id)
}

/// Der eigentliche Verkauf; sell_with_tick ruft ihn nach der Tick-Prüfung mit denselben Accounts.
pub(crate) fn execute(ctx: &mut Sell, side: u8, shares: u64, min_amount_out: u64, tick_id: u64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    require!(side == SIDE_A || side == SIDE_B, BattleError::InvalidSide);
    require!(shares > 0, BattleError::InvalidParam);
    let config = &ctx.config;
    let market = &mut ctx.market;
    require_tradable(config, market, tick_id)?;
    // Verkäufe verbrauchen kein Session-Budget (Geld fließt zum Owner).
    authorize(&ctx.authority.key(), &ctx.owner.key(), &mut ctx.session, 0, now)?;

    let pos = &mut ctx.position;
    let held = if side == SIDE_A { pos.shares_a } else { pos.shares_b };
    require!(shares <= held, BattleError::InsufficientShares);
    let exposure_before = exposure(market);

    let (gross, r_a, r_b) = curve_sell(market.r_a, market.r_b, side, shares)?;
    let fee = bps_ceil(gross, current_fee_bps(config, market))?;
    let payout = sub_u64(gross, fee)?;
    require!(payout >= min_amount_out, BattleError::PayoutBelowMinimum);

    let vault_info = ctx.lp_vault.to_account_info();
    let source = ctx.collateral_vault.to_account_info();
    let liquidity = ctx.liquidity_vault.to_account_info();
    let fee_acc = ctx.fee_vault.to_account_info();
    let treasury = ctx.treasury_usdc.to_account_info();
    let token_program = ctx.token_program.to_account_info();
    let owner_usdc = ctx.owner_usdc.to_account_info();
    let vault = &mut ctx.lp_vault;
    // Reicht das Collateral des Markts nicht, kommt die Differenz aus dem LP-Kapital.
    if gross > market.collateral_in {
        let draw = sub_u64(gross, market.collateral_in)?;
        usdc_from_vault(&liquidity, &source, &vault_info, vault.bump, &token_program, draw)?;
        vault.owned_liquidity_usd = sub_u64(vault.owned_liquidity_usd, draw)?;
        market.house_paid = add_u64(market.house_paid, draw)?;
        market.house_pnl = add_i64(market.house_pnl, -(draw as i64))?;
        market.collateral_in = add_u64(market.collateral_in, draw)?;
    }
    market.collateral_in = sub_u64(market.collateral_in, gross)?;

    usdc_from_vault(&source, &owner_usdc, &vault_info, vault.bump, &token_program, payout)?;
    // Gebühr bleibt zunächst im Collateral-Vault und wird von dort verteilt.
    let sinks = FeeSinks {
        source: &source,
        liquidity: &liquidity,
        fee: &fee_acc,
        treasury: &treasury,
        lp_vault: &vault_info,
        lp_vault_bump: vault.bump,
        token_program: &token_program,
    };
    let split = pay_fee(&sinks, vault, config, fee)?;
    // Creator-Anteil der gehandelten Seite (PLAN §14): bleibt im collateral_vault, bis credit_creators ihn überweist
    if side == SIDE_A {
        market.creator_fees_a = add_u64(market.creator_fees_a, split.creator)?;
    } else {
        market.creator_fees_b = add_u64(market.creator_fees_b, split.creator)?;
    }

    // Kostenbasis DIESER Seite anteilig abbauen (floor), Anteile reduzieren.
    if side == SIDE_A {
        let cost_removed = mul_div_floor(pos.cost_basis_a, shares as u128, held as u128)?;
        pos.cost_basis_a = sub_u64(pos.cost_basis_a, cost_removed)?;
        market.cost_basis_total = sub_u64(market.cost_basis_total, cost_removed)?;
        pos.shares_a = sub_u64(pos.shares_a, shares)?;
        market.shares_out_a = sub_u64(market.shares_out_a, shares)?;
    } else {
        let cost_removed = mul_div_floor(pos.cost_basis_b, shares as u128, held as u128)?;
        pos.cost_basis_b = sub_u64(pos.cost_basis_b, cost_removed)?;
        market.cost_basis_total = sub_u64(market.cost_basis_total, cost_removed)?;
        pos.shares_b = sub_u64(pos.shares_b, shares)?;
        market.shares_out_b = sub_u64(market.shares_out_b, shares)?;
    }
    market.r_a = r_a;
    market.r_b = r_b;
    market.p_pool_bps = price_a_bps(r_a, r_b)?;
    // Ein Verkauf senkt das Collateral und hebt die Haftung der anderen Seite: derselbe Deckel wie beim Kauf
    // (Review 05.09.2026: ohne diesen Guard lag die B-Haftung nach einem A-Ausverkauf bei 933 gegen e_max 400).
    let exposure_after = exposure(market);
    require!(exposure_after <= market.e_max || exposure_after <= exposure_before, BattleError::ExposureCapExceeded);
    track_exposure(vault, exposure_before, exposure_after)?;

    emit!(Traded {
        market: market.key(),
        owner: ctx.owner.key(),
        side,
        kind: 1,
        shares,
        gross,
        fee,
        price_bps: ((gross as u128 * BPS) / shares as u128) as u16,
        tick_id,
        timestamp: now,
        creator_fee: split.creator,
    });
    Ok(())
}
