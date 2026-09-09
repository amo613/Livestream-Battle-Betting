//! Kauf von Anteilen einer Seite gegen tUSDC. Owner signiert selbst oder per Session-Key.
use anchor_lang::prelude::*;
use anchor_spl::token::{Token, TokenAccount};

use crate::constants::*;
use crate::errors::BattleError;
use crate::events::Traded;
use crate::instructions::user::{authorize, current_fee_bps, require_tradable};
use crate::state::{Config, LpVault, Market, Position, Session};
use crate::utils::curve::{buy as curve_buy, price_a_bps};
use crate::utils::math::{add_u64, bps_ceil, sub_u64};
use crate::utils::transfer::{usdc_from_user, usdc_from_user_via_session};
use crate::utils::vault::{exposure, pay_fee, track_exposure, FeeSinks};

#[derive(Accounts)]
pub struct Buy<'info> {
    /// Owner selbst oder der Session-Key; zahlt Rent für eine neue Position und die Tx-Gebühr.
    #[account(mut)]
    pub authority: Signer<'info>,
    /// CHECK: Positionsinhaber; muss Signer sein oder Owner der übergebenen Session.
    pub owner: UncheckedAccount<'info>,
    #[account(mut, seeds = [SESSION_SEED, owner.key().as_ref(), authority.key().as_ref()], bump = session.bump)]
    pub session: Option<Box<Account<'info, Session>>>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [LP_VAULT_SEED], bump = lp_vault.bump)]
    pub lp_vault: Box<Account<'info, LpVault>>,
    #[account(mut, seeds = [MARKET_SEED, &market.battle_id.to_le_bytes()], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(init_if_needed, payer = authority, space = Position::LEN, seeds = [POSITION_SEED, market.key().as_ref(), owner.key().as_ref()], bump)]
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
    pub system_program: Program<'info, System>,
}

pub(crate) fn handler(ctx: Context<Buy>, side: u8, gross: u64, min_shares_out: u64, tick_id: u64) -> Result<()> {
    execute(ctx.accounts, ctx.bumps.position, side, gross, min_shares_out, tick_id)
}

/// Der eigentliche Kauf; buy_with_tick ruft ihn nach der Tick-Prüfung mit denselben Accounts.
pub(crate) fn execute(ctx: &mut Buy, position_bump: u8, side: u8, gross: u64, min_shares_out: u64, tick_id: u64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    require!(side == SIDE_A || side == SIDE_B, BattleError::InvalidSide);
    require!(gross > 0, BattleError::InvalidParam);
    let config = &ctx.config;
    let market = &mut ctx.market;
    require_tradable(config, market, tick_id)?;

    let via_session = authorize(&ctx.authority.key(), &ctx.owner.key(), &mut ctx.session, gross, now)?;

    let fee = bps_ceil(gross, current_fee_bps(config, market))?;
    let net = sub_u64(gross, fee)?;
    require!(net > 0, BattleError::InvalidParam);
    require!((net as u128) * BPS <= (market.l as u128) * MAX_TRADE_OF_L_BPS, BattleError::TradeTooLarge);

    let (out, r_a, r_b) = curve_buy(market.r_a, market.r_b, side, net)?;
    require!(out > 0 && out >= min_shares_out, BattleError::SharesBelowMinimum);

    let exposure_before = exposure(market);
    market.r_a = r_a;
    market.r_b = r_b;
    if side == SIDE_A {
        market.shares_out_a = add_u64(market.shares_out_a, out)?;
    } else {
        market.shares_out_b = add_u64(market.shares_out_b, out)?;
    }
    market.collateral_in = add_u64(market.collateral_in, net)?;
    market.cost_basis_total = add_u64(market.cost_basis_total, net)?;
    market.p_pool_bps = price_a_bps(r_a, r_b)?;
    let exposure_after = exposure(market);
    require!(exposure_after <= market.e_max || exposure_after <= exposure_before, BattleError::ExposureCapExceeded);
    track_exposure(&mut ctx.lp_vault, exposure_before, exposure_after)?;

    // Geld: brutto in den Collateral-Vault, Gebühr von dort an LP/Treasury.
    if via_session {
        let s = ctx.session.as_ref().unwrap();
        usdc_from_user_via_session(
            &ctx.owner_usdc.to_account_info(),
            &ctx.collateral_vault.to_account_info(),
            &s.to_account_info(),
            &ctx.owner.key(),
            &ctx.authority.key(),
            s.bump,
            &ctx.token_program.to_account_info(),
            gross,
        )?;
    } else {
        usdc_from_user(
            &ctx.owner_usdc.to_account_info(),
            &ctx.collateral_vault.to_account_info(),
            &ctx.authority.to_account_info(),
            &ctx.token_program.to_account_info(),
            gross,
        )?;
    }
    let vault_info = ctx.lp_vault.to_account_info();
    let source = ctx.collateral_vault.to_account_info();
    let liquidity = ctx.liquidity_vault.to_account_info();
    let fee_acc = ctx.fee_vault.to_account_info();
    let treasury = ctx.treasury_usdc.to_account_info();
    let token_program = ctx.token_program.to_account_info();
    let vault = &mut ctx.lp_vault;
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

    let pos = &mut ctx.position;
    if pos.owner == Pubkey::default() {
        pos.owner = ctx.owner.key();
        pos.market = market.key();
        pos.bump = position_bump;
        pos.rent_payer = ctx.authority.key();
    } else {
        require!(pos.owner == ctx.owner.key() && pos.market == market.key(), BattleError::NotAuthorized);
    }
    if side == SIDE_A {
        pos.shares_a = add_u64(pos.shares_a, out)?;
        pos.cost_basis_a = add_u64(pos.cost_basis_a, net)?;
    } else {
        pos.shares_b = add_u64(pos.shares_b, out)?;
        pos.cost_basis_b = add_u64(pos.cost_basis_b, net)?;
    }

    emit!(Traded {
        market: market.key(),
        owner: ctx.owner.key(),
        side,
        kind: 0,
        shares: out,
        gross,
        fee,
        price_bps: ((net as u128 * BPS) / out as u128) as u16,
        tick_id,
        timestamp: now,
        creator_fee: split.creator,
    });
    Ok(())
}
