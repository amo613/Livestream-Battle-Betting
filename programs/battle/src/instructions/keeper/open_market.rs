//! Markt öffnen (Keeper): Reserven aus p0 und L(τ), Haus-Exposure e_max im Vault reservieren.
use anchor_lang::prelude::*;

use crate::constants::*;
use crate::errors::BattleError;
use crate::events::MarketOpened;
use crate::state::{Config, LpVault, Market, OpenMarketParams};
use crate::utils::curve::{l_of_tau, price_a_bps, reserves_for};
use crate::utils::math::{add_u64, mul_div_floor};

#[derive(Accounts)]
#[instruction(params: OpenMarketParams)]
pub struct OpenMarket<'info> {
    #[account(mut)]
    pub keeper: Signer<'info>,
    #[account(
        seeds = [CONFIG_SEED], bump = config.bump,
        constraint = !config.paused @ BattleError::Paused,
        constraint = config.keeper_authority == keeper.key() @ BattleError::NotAuthorized,
    )]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [LP_VAULT_SEED], bump = lp_vault.bump)]
    pub lp_vault: Box<Account<'info, LpVault>>,
    #[account(init, payer = keeper, space = Market::LEN, seeds = [MARKET_SEED, &params.battle_id.to_le_bytes()], bump)]
    pub market: Box<Account<'info, Market>>,
    pub system_program: Program<'info, System>,
}

pub(crate) fn handler(ctx: Context<OpenMarket>, p: OpenMarketParams) -> Result<()> {
    require!((P_MIN_BPS as u16..=P_MAX_BPS as u16).contains(&p.p0_bps), BattleError::InvalidParam);
    require!(p.l0 > 0, BattleError::InvalidParam);
    require!(p.duration_s > 0 && p.duration_s <= MAX_DURATION_S, BattleError::InvalidParam);
    require!(p.tau_s <= p.duration_s, BattleError::InvalidParam);
    require!(p.creator_a != p.creator_b, BattleError::InvalidParam);
    // Uhr-Prüfung (PLAN §14.7): kein Markt für ein Battle, das laut Start und Dauer schon vorbei ist. Schutz gegen einen
    // Fehler der eigenen Engine (geschlossene Adresse für ein beendetes Battle neu anlegen), nicht gegen einen bösartigen
    // Keeper: Start und Dauer kommen vom Keeper selbst, der als Oracle ohnehin vertraut ist (Scores, Resolve).
    require!(p.start_ms / 1000 + p.duration_s as i64 > Clock::get()?.unix_timestamp, BattleError::BattleOver);

    let config = &ctx.accounts.config;
    let vault = &mut ctx.accounts.lp_vault;
    let e_max = mul_div_floor(p.l0, config.e_max_bps as u128, BPS)?;
    let locked_after = add_u64(vault.total_locked_usd, e_max)?;
    require!(
        (locked_after as u128) * BPS <= (vault.owned_liquidity_usd as u128) * (vault.max_utilization_open_bps as u128),
        BattleError::VaultUtilizationFull
    );
    vault.total_locked_usd = locked_after;

    let l = l_of_tau(p.l0, p.tau_s, p.duration_s)?;
    let (r_a, r_b) = reserves_for(l, p.p0_bps)?;
    let m = &mut ctx.accounts.market;
    m.battle_id = p.battle_id;
    m.creator_a = p.creator_a;
    m.creator_b = p.creator_b;
    m.status = if p.tau_s < SUSPEND_TAU_S { MARKET_SUSPENDED } else { MARKET_OPEN };
    m.curve_type = config.default_curve_type;
    m.winner = WINNER_NONE;
    m.halted = false;
    m.bump = ctx.bumps.market;
    m.l0 = p.l0;
    m.l = l;
    m.r_a = r_a;
    m.r_b = r_b;
    m.p_model_bps = p.p0_bps;
    m.p_pool_bps = price_a_bps(r_a, r_b)?;
    m.tick_id = 0;
    m.tau_s = p.tau_s;
    m.duration_s = p.duration_s;
    m.start_ms = p.start_ms;
    m.e_max = e_max;
    m.opened_ts = Clock::get()?.unix_timestamp;

    emit!(MarketOpened {
        market: m.key(),
        battle_id: p.battle_id,
        creator_a: p.creator_a,
        creator_b: p.creator_b,
        p0_bps: p.p0_bps,
        l0: p.l0,
        e_max,
        timestamp: m.opened_ts,
    });
    Ok(())
}
