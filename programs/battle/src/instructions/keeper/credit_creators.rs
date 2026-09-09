//! Creator-Beteiligung (PLAN §14): nach Resolve oder Void wandern die je Seite gesammelten Creator-Anteile aus dem
//! collateral_vault in die Token-Konten der beiden Creator. Zwei Transfers je Battle statt zwei je Trade. Legt
//! Creator-Account und Token-Konto beim ersten Mal an (Rent zahlt der Keeper). Idempotent über `creators_credited`.
use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, Token, TokenAccount};

use crate::constants::*;
use crate::errors::BattleError;
use crate::events::CreatorCredited;
use crate::state::{Config, Creator, LpVault, Market};
use crate::utils::math::add_u64;
use crate::utils::transfer::usdc_from_vault;

#[derive(Accounts)]
pub struct CreditCreators<'info> {
    #[account(mut)]
    pub keeper: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, constraint = config.keeper_authority == keeper.key() @ BattleError::NotAuthorized)]
    pub config: Box<Account<'info, Config>>,
    #[account(seeds = [LP_VAULT_SEED], bump = lp_vault.bump)]
    pub lp_vault: Box<Account<'info, LpVault>>,
    #[account(mut, seeds = [MARKET_SEED, &market.battle_id.to_le_bytes()], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(address = config.usdc_mint @ BattleError::InvalidParam)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    #[account(mut, address = lp_vault.collateral_vault @ BattleError::InvalidParam)]
    pub collateral_vault: Box<Account<'info, TokenAccount>>,
    #[account(init_if_needed, payer = keeper, space = Creator::LEN, seeds = [CREATOR_SEED, &market.creator_a.to_le_bytes()], bump)]
    pub creator_a: Box<Account<'info, Creator>>,
    #[account(init_if_needed, payer = keeper, seeds = [CREATOR_VAULT_SEED, &market.creator_a.to_le_bytes()], bump, token::mint = usdc_mint, token::authority = creator_a)]
    pub creator_a_vault: Box<Account<'info, TokenAccount>>,
    #[account(init_if_needed, payer = keeper, space = Creator::LEN, seeds = [CREATOR_SEED, &market.creator_b.to_le_bytes()], bump)]
    pub creator_b: Box<Account<'info, Creator>>,
    #[account(init_if_needed, payer = keeper, seeds = [CREATOR_VAULT_SEED, &market.creator_b.to_le_bytes()], bump, token::mint = usdc_mint, token::authority = creator_b)]
    pub creator_b_vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

/// Neu angelegte Creator-Accounts tragen ihre ID und Bumps; bestehende bleiben unverändert.
pub(crate) fn init_creator(c: &mut Creator, tiktok_user_id: u64, bump: u8, vault_bump: u8) {
    if c.tiktok_user_id == 0 {
        c.tiktok_user_id = tiktok_user_id;
        c.bump = bump;
        c.vault_bump = vault_bump;
    }
}

pub(crate) fn handler(ctx: Context<CreditCreators>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let market = &mut ctx.accounts.market;
    require!(market.status == MARKET_RESOLVED || market.status == MARKET_VOID, BattleError::MarketNotFinalized);
    require!(!market.creators_credited, BattleError::CreatorsAlreadyCredited);

    init_creator(&mut ctx.accounts.creator_a, market.creator_a, ctx.bumps.creator_a, ctx.bumps.creator_a_vault);
    init_creator(&mut ctx.accounts.creator_b, market.creator_b, ctx.bumps.creator_b, ctx.bumps.creator_b_vault);

    let vault_info = ctx.accounts.lp_vault.to_account_info();
    let token_program = ctx.accounts.token_program.to_account_info();
    let source = ctx.accounts.collateral_vault.to_account_info();
    let sides = [
        (SIDE_A, market.creator_fees_a, ctx.accounts.creator_a_vault.to_account_info()),
        (SIDE_B, market.creator_fees_b, ctx.accounts.creator_b_vault.to_account_info()),
    ];
    for (side, amount, target) in sides {
        // Eine Seite ohne Gebühren ist keine Gutschrift: keine Frist verlängern, kein Event (PLAN §14 Verfall)
        if amount == 0 {
            continue;
        }
        usdc_from_vault(&source, &target, &vault_info, ctx.accounts.lp_vault.bump, &token_program, amount)?;
        let creator = if side == SIDE_A { &mut ctx.accounts.creator_a } else { &mut ctx.accounts.creator_b };
        creator.accrued = add_u64(creator.accrued, amount)?;
        creator.last_accrual_ts = now;
        emit!(CreatorCredited { market: market.key(), creator_id: creator.tiktok_user_id, side, amount, timestamp: now });
    }
    market.creators_credited = true;
    Ok(())
}
