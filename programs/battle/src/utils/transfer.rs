//! tUSDC-Flüsse: Nutzer → Vault (Owner oder Session-PDA als Delegate) und Vault → X (LpVault-PDA signiert).
use anchor_lang::prelude::*;
use anchor_spl::token::{self, Transfer};

use crate::constants::{CREATOR_SEED, LP_VAULT_SEED, SESSION_SEED};

pub fn usdc_from_user<'info>(
    from: &AccountInfo<'info>,
    to: &AccountInfo<'info>,
    authority: &AccountInfo<'info>,
    token_program: &AccountInfo<'info>,
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    token::transfer(
        CpiContext::new(*token_program.key, Transfer { from: from.clone(), to: to.clone(), authority: authority.clone() }),
        amount,
    )
}

/// Transfer vom Nutzerkonto, autorisiert durch die Session-PDA (SPL-Delegate).
pub fn usdc_from_user_via_session<'info>(
    from: &AccountInfo<'info>,
    to: &AccountInfo<'info>,
    session: &AccountInfo<'info>,
    owner: &Pubkey,
    session_key: &Pubkey,
    bump: u8,
    token_program: &AccountInfo<'info>,
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    let seeds: &[&[&[u8]]] = &[&[SESSION_SEED, owner.as_ref(), session_key.as_ref(), &[bump]]];
    token::transfer(
        CpiContext::new_with_signer(
            *token_program.key,
            Transfer { from: from.clone(), to: to.clone(), authority: session.clone() },
            seeds,
        ),
        amount,
    )
}

pub fn usdc_from_vault<'info>(
    from: &AccountInfo<'info>,
    to: &AccountInfo<'info>,
    lp_vault: &AccountInfo<'info>,
    lp_vault_bump: u8,
    token_program: &AccountInfo<'info>,
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    let seeds: &[&[&[u8]]] = &[&[LP_VAULT_SEED, &[lp_vault_bump]]];
    token::transfer(
        CpiContext::new_with_signer(
            *token_program.key,
            Transfer { from: from.clone(), to: to.clone(), authority: lp_vault.clone() },
            seeds,
        ),
        amount,
    )
}

/// Transfer aus dem Token-Konto eines Creators; die Creator-PDA [b"creator", tiktok_user_id] signiert (PLAN §14).
pub fn usdc_from_creator_vault<'info>(
    from: &AccountInfo<'info>,
    to: &AccountInfo<'info>,
    creator: &AccountInfo<'info>,
    tiktok_user_id: u64,
    bump: u8,
    token_program: &AccountInfo<'info>,
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    let id = tiktok_user_id.to_le_bytes();
    let seeds: &[&[&[u8]]] = &[&[CREATOR_SEED, &id, &[bump]]];
    token::transfer(
        CpiContext::new_with_signer(
            *token_program.key,
            Transfer { from: from.clone(), to: to.clone(), authority: creator.clone() },
            seeds,
        ),
        amount,
    )
}
