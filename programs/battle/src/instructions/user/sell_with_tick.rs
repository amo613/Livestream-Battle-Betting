//! Verkauf mit signiertem Oracle-Tick (PLAN.md §13), Gegenstück zu buy_with_tick.
use anchor_lang::prelude::*;

use crate::errors::BattleError;
use crate::instructions::user::admit_signed_tick;
// Glob-Import: die zusammengesetzten Accounts brauchen die von Anchor generierten Begleit-Typen (SellBumps, Client-Module).
use crate::instructions::user::sell::*;
use crate::state::SignedTick;

#[derive(Accounts)]
pub struct SellWithTick<'info> {
    pub trade: Sell<'info>,
    /// CHECK: Instructions-Sysvar, Adresse wird geprüft; daraus liest das Programm die Ed25519-Instruction davor.
    #[account(address = Pubkey::new_from_array(solana_instructions_sysvar::ID.to_bytes()) @ BattleError::InvalidParam)]
    pub instructions_sysvar: UncheckedAccount<'info>,
}

pub(crate) fn handler(ctx: Context<SellWithTick>, side: u8, shares: u64, min_amount_out: u64, tick: SignedTick) -> Result<()> {
    admit_signed_tick(&ctx.accounts.trade.config, &mut ctx.accounts.trade.market, &ctx.accounts.instructions_sysvar, &tick)?;
    crate::instructions::user::sell::execute(&mut ctx.accounts.trade, side, shares, min_amount_out, tick.tick_id)
}
