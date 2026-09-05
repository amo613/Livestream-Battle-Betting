pub mod buy;
pub mod claim;
pub mod create_session;
pub mod revoke_session;
pub mod sell;

use anchor_lang::prelude::*;

use crate::constants::*;
use crate::errors::BattleError;
use crate::state::{Config, Market, Session};
use crate::utils::curve::fee_bps;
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
