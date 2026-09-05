//! Session anlegen: der Owner signiert einmal; danach signiert der Browser-Key Trades.
//! Der Client hängt im selben Tx `spl_token::approve(owner_usdc, delegate = Session-PDA, max_spend)`
//! und einen kleinen SOL-Transfer an den Session-Key (Tx-Gebühren) an.
use anchor_lang::prelude::*;

use crate::constants::*;
use crate::errors::BattleError;
use crate::events::SessionCreated;
use crate::state::Session;

#[derive(Accounts)]
pub struct CreateSession<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    /// CHECK: der Browser-Keypair; nur die Adresse wird gespeichert.
    pub session_key: UncheckedAccount<'info>,
    #[account(init, payer = owner, space = Session::LEN, seeds = [SESSION_SEED, owner.key().as_ref(), session_key.key().as_ref()], bump)]
    pub session: Box<Account<'info, Session>>,
    pub system_program: Program<'info, System>,
}

pub(crate) fn handler(ctx: Context<CreateSession>, expires_ts: i64, max_spend_usd: u64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    require!(expires_ts > now && expires_ts <= now + MAX_SESSION_SECONDS, BattleError::InvalidParam);
    require!(max_spend_usd > 0, BattleError::InvalidParam);
    let s = &mut ctx.accounts.session;
    s.owner = ctx.accounts.owner.key();
    s.session_key = ctx.accounts.session_key.key();
    s.expires_ts = expires_ts;
    s.max_spend_usd = max_spend_usd;
    s.spent_usd = 0;
    s.bump = ctx.bumps.session;
    emit!(SessionCreated { owner: s.owner, session_key: s.session_key, expires_ts, max_spend_usd, timestamp: now });
    Ok(())
}
