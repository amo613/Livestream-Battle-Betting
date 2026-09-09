//! Verfall (PLAN §14): 180 Tage nach der letzten Gutschrift darf Admin oder Keeper den Rest eines Creator-Kontos an die
//! Treasury überweisen, verifiziert oder nicht. Jede Gutschrift startet die Frist neu.
use anchor_lang::prelude::*;
use anchor_spl::token::{Token, TokenAccount};

use crate::constants::*;
use crate::errors::BattleError;
use crate::events::CreatorSwept;
use crate::state::{Config, Creator};
use crate::utils::math::add_u64;
use crate::utils::transfer::usdc_from_creator_vault;

#[derive(Accounts)]
#[instruction(tiktok_user_id: u64)]
pub struct SweepCreator<'info> {
    pub authority: Signer<'info>,
    #[account(
        seeds = [CONFIG_SEED], bump = config.bump,
        constraint = config.keeper_authority == authority.key() || config.admin == authority.key() @ BattleError::NotAuthorized,
    )]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [CREATOR_SEED, &tiktok_user_id.to_le_bytes()], bump = creator.bump)]
    pub creator: Box<Account<'info, Creator>>,
    #[account(mut, seeds = [CREATOR_VAULT_SEED, &tiktok_user_id.to_le_bytes()], bump = creator.vault_bump)]
    pub creator_vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, address = config.treasury_usdc @ BattleError::InvalidParam)]
    pub treasury_usdc: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

pub(crate) fn handler(ctx: Context<SweepCreator>, tiktok_user_id: u64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let c = &mut ctx.accounts.creator;
    require!(now - c.last_accrual_ts >= CREATOR_EXPIRY_S, BattleError::CreatorNotExpired);
    let amount = ctx.accounts.creator_vault.amount;
    require!(amount > 0, BattleError::NothingToClaim);
    usdc_from_creator_vault(
        &ctx.accounts.creator_vault.to_account_info(),
        &ctx.accounts.treasury_usdc.to_account_info(),
        &c.to_account_info(),
        tiktok_user_id,
        c.bump,
        &ctx.accounts.token_program.to_account_info(),
        amount,
    )?;
    c.swept = add_u64(c.swept, amount)?;
    emit!(CreatorSwept { creator_id: tiktok_user_id, amount, timestamp: now });
    Ok(())
}
