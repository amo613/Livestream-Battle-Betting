//! Session schließen (Owner). Der Client hängt `spl_token::revoke(owner_usdc)` an.
use anchor_lang::prelude::*;

use crate::constants::*;
use crate::errors::BattleError;
use crate::state::Session;

#[derive(Accounts)]
pub struct RevokeSession<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut, close = owner, seeds = [SESSION_SEED, owner.key().as_ref(), session.session_key.as_ref()], bump = session.bump, has_one = owner @ BattleError::NotAuthorized)]
    pub session: Box<Account<'info, Session>>,
}

pub(crate) fn handler(_ctx: Context<RevokeSession>) -> Result<()> {
    Ok(())
}
