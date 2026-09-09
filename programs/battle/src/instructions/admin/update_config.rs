use anchor_lang::prelude::*;

use crate::constants::*;
use crate::errors::BattleError;
use crate::state::Config;

#[derive(Accounts)]
pub struct UpdateConfig<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ BattleError::NotAuthorized)]
    pub config: Box<Account<'info, Config>>,
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn handler(
    ctx: Context<UpdateConfig>,
    keeper_authority: Option<Pubkey>,
    treasury_usdc: Option<Pubkey>,
    paused: Option<bool>,
    fee_base_bps: Option<u16>,
    fee_ramp_bps: Option<u16>,
    e_max_bps: Option<u16>,
    protocol_fee_share_bps: Option<u16>,
    creator_fee_share_bps: Option<u16>,
) -> Result<()> {
    let c = &mut ctx.accounts.config;
    if let Some(k) = keeper_authority {
        c.keeper_authority = k;
    }
    if let Some(t) = treasury_usdc {
        c.treasury_usdc = t;
    }
    if let Some(p) = paused {
        c.paused = p;
    }
    if let Some(v) = fee_base_bps {
        require!(v <= MAX_FEE_BPS, BattleError::InvalidParam);
        c.fee_base_bps = v;
    }
    if let Some(v) = fee_ramp_bps {
        require!(v <= MAX_FEE_BPS, BattleError::InvalidParam);
        c.fee_ramp_bps = v;
    }
    if let Some(v) = e_max_bps {
        require!(v > 0 && v <= 10_000, BattleError::InvalidParam);
        c.e_max_bps = v;
    }
    if let Some(v) = protocol_fee_share_bps {
        require!(v <= 10_000, BattleError::InvalidParam);
        c.protocol_fee_share_bps = v;
    }
    if let Some(v) = creator_fee_share_bps {
        c.creator_fee_share_bps = v;
    }
    // Creator- und Protokollanteil zusammen dürfen die Gebühr nicht übersteigen (Rest sind die LPs)
    require!(c.protocol_fee_share_bps as u32 + c.creator_fee_share_bps as u32 <= 10_000, BattleError::InvalidParam);
    Ok(())
}
