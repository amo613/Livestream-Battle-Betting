pub mod buy;
pub mod buy_with_tick;
pub mod claim;
pub mod claim_creator;
pub mod create_session;
pub mod revoke_session;
pub mod sell;
pub mod sell_with_tick;

use anchor_lang::prelude::*;

use crate::constants::*;
use crate::errors::BattleError;
use crate::instructions::keeper::post_tick::apply_tick_to_market;
use crate::state::{Config, Market, Session, SignedTick};
use crate::utils::curve::fee_bps;
use crate::utils::ed25519::verify_signed_tick;
use crate::utils::math::add_u64;

/// Handelbar: nicht pausiert, nicht gehalten, Status Open, Trade gegen den aktuellen Tick, und die
/// Uhr sagt, dass das Battle noch läuft (unabhängig davon, ob der Keeper-Halt gelandet ist).
pub(crate) fn require_tradable(config: &Config, market: &Market, tick_id: u64) -> Result<()> {
    require!(!config.paused, BattleError::Paused);
    require!(!market.halted, BattleError::MarketHalted);
    require!(market.status == MARKET_OPEN, BattleError::MarketNotOpen);
    require!(market.tick_id == tick_id, BattleError::StaleTick);
    let now = Clock::get()?.unix_timestamp;
    let closes_at = market.start_ms / 1000 + market.duration_s as i64 - SUSPEND_TAU_S as i64;
    require!(now <= closes_at, BattleError::BattleOver);
    Ok(())
}

/// Signierten Tick zulassen (PLAN.md §13): gehört zu diesem Markt, vom Keeper signiert, frisch; ist er neuer als der
/// Markt-Stand, wird er wie post_tick angewendet, ist er gleich, hat ihn ein früherer Trade schon angewendet.
/// Älter ⇒ StaleTick aus require_tradable (der Trade bepreist immer gegen den aktuellen Markt-Tick).
pub(crate) fn admit_signed_tick(config: &Config, market: &mut Market, instructions_sysvar: &AccountInfo, tick: &SignedTick) -> Result<()> {
    require!(tick.battle_id == market.battle_id, BattleError::TickMarketMismatch);
    verify_signed_tick(instructions_sysvar, &config.keeper_authority, tick)?;
    let now = Clock::get()?.unix_timestamp;
    require!(tick.issued_ts <= now + TICK_MAX_SKEW_S && now - tick.issued_ts <= TICK_MAX_AGE_S, BattleError::TickExpired);
    if tick.tick_id > market.tick_id {
        apply_tick_to_market(market, &tick.as_payload())?;
    }
    Ok(())
}

pub(crate) fn current_fee_bps(config: &Config, market: &Market) -> u16 {
    fee_bps(market.tau_s, market.duration_s, config.fee_base_bps, config.fee_ramp_bps)
}

/// Autorisierung: entweder signiert der Owner selbst, oder ein Session-Key mit gültiger Session-PDA.
/// Liefert true, wenn über die Session gehandelt wird (Transfer dann per Session-PDA als Delegate).
pub(crate) fn authorize(authority: &Pubkey, owner: &Pubkey, session: &mut Option<Box<Account<Session>>>, spend: u64, now: i64) -> Result<bool> {
    match session {
        Some(s) => {
            require!(s.owner == *owner && s.session_key == *authority, BattleError::SessionMismatch);
            require!(now < s.expires_ts, BattleError::SessionExpired);
            let spent = add_u64(s.spent_usd, spend)?;
            require!(spent <= s.max_spend_usd, BattleError::SessionSpendExceeded);
            s.spent_usd = spent;
            Ok(true)
        }
        None => {
            require!(authority == owner, BattleError::NotAuthorized);
            Ok(false)
        }
    }
}
