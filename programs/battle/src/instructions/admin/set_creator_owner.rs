//! Bio-Verifikation abgeschlossen (PLAN §14): Besitzer-Wallet eines Creators eintragen. Der Keeper (Web-Route) setzt den
//! ersten Besitzer; ein bestehender Besitzer wird nur vom Admin überschrieben (Support-Fall). Legt Creator-Account und
//! Token-Konto an, falls der Creator noch in keinem Markt war.
use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, Token, TokenAccount};

use crate::constants::*;
use crate::errors::BattleError;
use crate::events::CreatorOwnerSet;
use crate::instructions::keeper::credit_creators::init_creator;
use crate::state::{Config, Creator};

#[derive(Accounts)]
#[instruction(tiktok_user_id: u64)]
pub struct SetCreatorOwner<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(
        seeds = [CONFIG_SEED], bump = config.bump,
        constraint = config.keeper_authority == authority.key() || config.admin == authority.key() @ BattleError::NotAuthorized,
    )]
    pub config: Box<Account<'info, Config>>,
    #[account(address = config.usdc_mint @ BattleError::InvalidParam)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    #[account(init_if_needed, payer = authority, space = Creator::LEN, seeds = [CREATOR_SEED, &tiktok_user_id.to_le_bytes()], bump)]
    pub creator: Box<Account<'info, Creator>>,
    #[account(init_if_needed, payer = authority, seeds = [CREATOR_VAULT_SEED, &tiktok_user_id.to_le_bytes()], bump, token::mint = usdc_mint, token::authority = creator)]
    pub creator_vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

pub(crate) fn handler(ctx: Context<SetCreatorOwner>, tiktok_user_id: u64, owner: Pubkey) -> Result<()> {
    require!(tiktok_user_id != 0 && owner != Pubkey::default(), BattleError::InvalidParam);
    let c = &mut ctx.accounts.creator;
    init_creator(c, tiktok_user_id, ctx.bumps.creator, ctx.bumps.creator_vault);
    if c.owner != Pubkey::default() && c.owner != owner {
        require!(ctx.accounts.config.admin == ctx.accounts.authority.key(), BattleError::NotAuthorized);
    }
    c.owner = owner;
    emit!(CreatorOwnerSet { creator_id: tiktok_user_id, owner, timestamp: Clock::get()?.unix_timestamp });
    Ok(())
}
