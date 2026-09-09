//! Creator holt sein Guthaben ab (PLAN §14): nur der eingetragene Besitzer, das ganze Token-Konto auf einmal.
use anchor_lang::prelude::*;
use anchor_spl::token::{Token, TokenAccount};

use crate::constants::*;
use crate::errors::BattleError;
use crate::events::CreatorClaimed;
use crate::state::{Config, Creator};
use crate::utils::math::add_u64;
use crate::utils::transfer::usdc_from_creator_vault;

#[derive(Accounts)]
#[instruction(tiktok_user_id: u64)]
pub struct ClaimCreator<'info> {
    pub owner: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [CREATOR_SEED, &tiktok_user_id.to_le_bytes()], bump = creator.bump)]
    pub creator: Box<Account<'info, Creator>>,
    #[account(mut, seeds = [CREATOR_VAULT_SEED, &tiktok_user_id.to_le_bytes()], bump = creator.vault_bump)]
    pub creator_vault: Box<Account<'info, TokenAccount>>,
    #[account(
        mut,
        constraint = owner_usdc.mint == config.usdc_mint @ BattleError::InvalidParam,
        constraint = owner_usdc.owner == owner.key() @ BattleError::NotAuthorized,
    )]
    pub owner_usdc: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

pub(crate) fn handler(ctx: Context<ClaimCreator>, tiktok_user_id: u64) -> Result<()> {
    let c = &mut ctx.accounts.creator;
    require!(c.owner != Pubkey::default(), BattleError::CreatorNotVerified);
    require!(c.owner == ctx.accounts.owner.key(), BattleError::NotAuthorized);
    let amount = ctx.accounts.creator_vault.amount;
    require!(amount > 0, BattleError::NothingToClaim);
    usdc_from_creator_vault(
        &ctx.accounts.creator_vault.to_account_info(),
        &ctx.accounts.owner_usdc.to_account_info(),
        &c.to_account_info(),
        tiktok_user_id,
        c.bump,
        &ctx.accounts.token_program.to_account_info(),
        amount,
    )?;
    c.claimed = add_u64(c.claimed, amount)?;
    emit!(CreatorClaimed { creator_id: tiktok_user_id, owner: c.owner, amount, timestamp: Clock::get()?.unix_timestamp });
    Ok(())
}
