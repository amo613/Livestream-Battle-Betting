//! Oracle-Tick (Keeper): Scores, Restzeit, Modellpreis ⇒ neue Tiefe und Reserven; Pause-Regeln.
use anchor_lang::prelude::*;

use crate::constants::*;
use crate::errors::BattleError;
use crate::events::TickPosted;
use crate::state::{Config, Market, TickPayload};
use crate::utils::curve::apply_tick;

#[derive(Accounts)]
pub struct PostTick<'info> {
    pub keeper: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, constraint = config.keeper_authority == keeper.key() @ BattleError::NotAuthorized)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [MARKET_SEED, &market.battle_id.to_le_bytes()], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
}

/// Tick auf den Markt anwenden: neue Tiefe und Reserven, Status nach der Uhr. Geteilt von post_tick (Keeper) und
/// buy_with_tick/sell_with_tick (signierter Tick des Nutzers). Liefert die neue Tiefe L.
pub(crate) fn apply_tick_to_market(m: &mut Market, t: &TickPayload) -> Result<u64> {
    require!(m.status != MARKET_RESOLVED && m.status != MARKET_VOID, BattleError::MarketFinalized);
    require!(t.tick_id > m.tick_id, BattleError::TickNotNewer);
    require!((P_MIN_BPS as u16..=P_MAX_BPS as u16).contains(&t.p_model_bps), BattleError::InvalidParam);
    require!(t.tau_s <= m.duration_s, BattleError::InvalidParam);

    let (l, _p_target, r_a, r_b) = apply_tick(m.l0, t.tau_s, m.duration_s, t.p_model_bps, m.r_a, m.r_b)?;
    m.l = l;
    m.r_a = r_a;
    m.r_b = r_b;
    m.p_model_bps = t.p_model_bps;
    m.p_pool_bps = crate::utils::curve::price_a_bps(r_a, r_b)?;
    m.tick_id = t.tick_id;
    m.tau_s = t.tau_s;
    m.score_a = t.score_a;
    m.score_b = t.score_b;
    // Nur die Uhr pausiert (τ < 8 s). Die frühere Sprung-Pause (Δlead > 25 % des Gesamtscores) ist seit 06.09.2026
    // raus: der Tick trägt den neuen Preis selbst, Trades gegen den alten Tick weist TickNotNewer/StaleTick ab,
    // und Geschenk-Schübe am Battle-Ende machten den Markt sonst genau dann unhandelbar, wenn gehandelt wird.
    m.status = if t.tau_s < SUSPEND_TAU_S { MARKET_SUSPENDED } else { MARKET_OPEN };
    Ok(l)
}

pub(crate) fn handler(ctx: Context<PostTick>, t: TickPayload) -> Result<()> {
    let m = &mut ctx.accounts.market;
    let l = apply_tick_to_market(m, &t)?;
    emit!(TickPosted {
        market: m.key(),
        tick_id: t.tick_id,
        tau_s: t.tau_s,
        score_a: t.score_a,
        score_b: t.score_b,
        p_model_bps: t.p_model_bps,
        p_pool_bps: m.p_pool_bps,
        l,
        status: m.status,
        timestamp: Clock::get()?.unix_timestamp,
    });
    Ok(())
}
