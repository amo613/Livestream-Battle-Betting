//! Kauf mit signiertem Oracle-Tick (PLAN.md §13): der Nutzer bringt den Modellpreis selbst mit, das Programm prüft
//! Signatur und Frische, wendet den Tick wie `post_tick` an und handelt dann wie `buy`.
use anchor_lang::prelude::*;

use crate::errors::BattleError;
use crate::instructions::user::admit_signed_tick;
// Glob-Import: die zusammengesetzten Accounts brauchen die von Anchor generierten Begleit-Typen (BuyBumps, Client-Module).
use crate::instructions::user::buy::*;
use crate::state::SignedTick;

#[derive(Accounts)]
pub struct BuyWithTick<'info> {
    pub trade: Buy<'info>,
    /// CHECK: Instructions-Sysvar, Adresse wird geprüft; daraus liest das Programm die Ed25519-Instruction davor.
    #[account(address = Pubkey::new_from_array(solana_instructions_sysvar::ID.to_bytes()) @ BattleError::InvalidParam)]
    pub instructions_sysvar: UncheckedAccount<'info>,
}

pub(crate) fn handler(ctx: Context<BuyWithTick>, side: u8, gross: u64, min_shares_out: u64, tick: SignedTick) -> Result<()> {
    admit_signed_tick(&ctx.accounts.trade.config, &mut ctx.accounts.trade.market, &ctx.accounts.instructions_sysvar, &tick)?;
    crate::instructions::user::buy::execute(&mut ctx.accounts.trade, ctx.bumps.trade.position, side, gross, min_shares_out, tick.tick_id)
}
