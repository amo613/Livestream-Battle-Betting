//! Vault-Buchführung: NAV, Gebührensplit (Protokoll/LP), Akkumulator, Exposure der Märkte.
use anchor_lang::prelude::*;

use crate::constants::*;
use crate::errors::BattleError;
use crate::state::{Config, LpVault, LpVaultParams, Market};
use crate::utils::math::*;
use crate::utils::transfer::usdc_from_vault;

/// NAV = owned − Σ Exposure offener Märkte (PLAN §5): Anteile werden nie zu einem Kurs bewertet, der
/// den schlimmsten Fall der offenen Märkte ignoriert. Beim Resolve/Void wandert das Ergebnis auf owned.
pub fn nav(vault: &LpVault) -> u64 {
    vault.owned_liquidity_usd.saturating_sub(vault.open_exposure_usd)
}

/// Exposure-Änderung eines Markts (Trade) im Vault nachführen.
pub fn track_exposure(vault: &mut LpVault, before: u64, after: u64) -> Result<()> {
    vault.open_exposure_usd = if after >= before {
        add_u64(vault.open_exposure_usd, after - before)?
    } else {
        vault.open_exposure_usd.saturating_sub(before - after)
    };
    Ok(())
}

pub fn nav_per_share_e6(vault: &LpVault) -> Result<u64> {
    if vault.total_shares == 0 {
        return Ok(1_000_000);
    }
    to_u64((nav(vault) as u128).checked_mul(1_000_000).ok_or(BattleError::MathOverflow)? / vault.total_shares as u128)
}

pub struct FeeSplit {
    pub lp: u64,
    pub protocol: u64,
    /// Creator der gehandelten Seite (PLAN §14): bleibt bis credit_creators im collateral_vault
    pub creator: u64,
    /// keine Anteile ⇒ LP-Anteil in owned (liquidity_vault) statt fee_vault
    pub lp_to_owned: bool,
}

/// Bucht eine Handelsgebühr: Creator-Anteil (floor, bleibt im Markt), Protokoll-Anteil (floor) an die Treasury, Rest an die LPs.
pub fn book_fee(vault: &mut LpVault, config: &Config, fee: u64) -> Result<FeeSplit> {
    let creator = bps_floor(fee, config.creator_fee_share_bps)?;
    let protocol = bps_floor(fee, config.protocol_fee_share_bps)?;
    let lp = sub_u64(sub_u64(fee, creator)?, protocol)?;
    let lp_to_owned = vault.total_shares == 0;
    if lp_to_owned {
        vault.owned_liquidity_usd = add_u64(vault.owned_liquidity_usd, lp)?;
    } else {
        vault.acc_fee_per_share = vault
            .acc_fee_per_share
            .checked_add((lp as u128).checked_mul(FEE_ACC_SCALE).ok_or(BattleError::MathOverflow)? / vault.total_shares as u128)
            .ok_or(BattleError::MathOverflow)?;
        vault.fee_pool_usd = add_u64(vault.fee_pool_usd, lp)?;
    }
    vault.cum_fees_usd = vault.cum_fees_usd.saturating_add(fee);
    Ok(FeeSplit { lp, protocol, creator, lp_to_owned })
}

pub fn pending_lp_fees(vault: &LpVault, shares: u64, checkpoint: u128) -> Result<u64> {
    if vault.acc_fee_per_share <= checkpoint || shares == 0 {
        return Ok(0);
    }
    let since = vault.acc_fee_per_share - checkpoint;
    to_u64((shares as u128).checked_mul(since).ok_or(BattleError::MathOverflow)? / FEE_ACC_SCALE)
}

/// Ziel-Konten einer Gebühr; `source` ist der collateral_vault.
pub struct FeeSinks<'a, 'info> {
    pub source: &'a AccountInfo<'info>,
    pub liquidity: &'a AccountInfo<'info>,
    pub fee: &'a AccountInfo<'info>,
    pub treasury: &'a AccountInfo<'info>,
    pub lp_vault: &'a AccountInfo<'info>,
    pub lp_vault_bump: u8,
    pub token_program: &'a AccountInfo<'info>,
}

/// Bucht und überweist eine Gebühr aus dem Collateral-Vault.
pub fn pay_fee(sinks: &FeeSinks, vault: &mut LpVault, config: &Config, fee: u64) -> Result<FeeSplit> {
    let split = book_fee(vault, config, fee)?;
    let lp_target = if split.lp_to_owned { sinks.liquidity } else { sinks.fee };
    usdc_from_vault(sinks.source, lp_target, sinks.lp_vault, sinks.lp_vault_bump, sinks.token_program, split.lp)?;
    usdc_from_vault(sinks.source, sinks.treasury, sinks.lp_vault, sinks.lp_vault_bump, sinks.token_program, split.protocol)?;
    Ok(split)
}

/// Haftung des Pools je Seite: Anteile, die 1 zahlen würden, minus Collateral im Markt.
pub fn liability(shares_out: u64, collateral_in: u64) -> u64 {
    shares_out.saturating_sub(collateral_in)
}

/// Gesamt-Exposure des Hauses für diesen Markt: schon gezahlt + schlimmster Fall aus Anteilen/Refunds.
pub fn exposure(m: &Market) -> u64 {
    let worst = liability(m.shares_out_a, m.collateral_in)
        .max(liability(m.shares_out_b, m.collateral_in))
        .max(m.cost_basis_total.saturating_sub(m.collateral_in));
    m.house_paid.saturating_add(worst)
}

pub fn validate_vault_params(p: &LpVaultParams) -> Result<()> {
    require!(p.lock_seconds <= MAX_LOCK_SECONDS, BattleError::InvalidParam);
    require!(p.max_utilization_open_bps > 0 && p.max_utilization_open_bps <= MAX_UTILIZATION_CAP_BPS, BattleError::InvalidParam);
    require!(
        p.max_utilization_withdraw_bps >= p.max_utilization_open_bps && p.max_utilization_withdraw_bps <= MAX_UTILIZATION_CAP_BPS,
        BattleError::InvalidParam
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cfg(protocol_bps: u16) -> Config {
        Config {
            admin: Pubkey::default(),
            pending_admin: Pubkey::default(),
            keeper_authority: Pubkey::default(),
            usdc_mint: Pubkey::default(),
            treasury_usdc: Pubkey::default(),
            protocol_fee_share_bps: protocol_bps,
            fee_base_bps: 100,
            fee_ramp_bps: 300,
            e_max_bps: 4_000,
            default_curve_type: 0,
            paused: false,
            bump: 0,
            creator_fee_share_bps: 0,
            _padding: [0; 62],
        }
    }

    fn vault(owned: u64, shares: u64) -> LpVault {
        LpVault {
            liquidity_vault: Pubkey::default(),
            collateral_vault: Pubkey::default(),
            fee_vault: Pubkey::default(),
            owned_liquidity_usd: owned,
            total_locked_usd: 0,
            total_shares: shares,
            fee_pool_usd: 0,
            acc_fee_per_share: 0,
            lock_seconds: 0,
            max_utilization_open_bps: 7_000,
            max_utilization_withdraw_bps: 8_500,
            min_deposit_usd: 0,
            cum_fees_usd: 0,
            cum_house_pnl: 0,
            bump: 0,
            open_exposure_usd: 0,
            _padding: [0; 32],
        }
    }

    #[test]
    fn fee_split_and_accumulator_match_domain_tests() {
        let c = cfg(2_000);
        let mut v = vault(1_000_000_000, 1_000_000_000);
        // 10 tUSDC Gebühr: 2 Protokoll, 8 LP ⇒ acc = 8e6·1e12/1e9 = 8e9
        let s = book_fee(&mut v, &c, 10_000_000).unwrap();
        assert_eq!((s.protocol, s.lp, s.lp_to_owned), (2_000_000, 8_000_000, false));
        assert_eq!(v.acc_fee_per_share, 8_000_000_000);
        assert_eq!(v.fee_pool_usd, 8_000_000);
        assert_eq!(pending_lp_fees(&v, 1_000_000_000, 0).unwrap(), 8_000_000);
        assert_eq!(pending_lp_fees(&v, 250_000_000, 0).unwrap(), 2_000_000);
        assert_eq!(pending_lp_fees(&v, 250_000_000, v.acc_fee_per_share).unwrap(), 0);
        // ohne Anteile geht der LP-Anteil in owned
        let mut empty = vault(0, 0);
        let s2 = book_fee(&mut empty, &c, 3).unwrap();
        assert!(s2.lp_to_owned);
        assert_eq!(empty.owned_liquidity_usd, 3);
    }

    #[test]
    fn nav_per_share() {
        assert_eq!(nav_per_share_e6(&vault(1_250_000_000, 1_000_000_000)).unwrap(), 1_250_000);
        assert_eq!(nav_per_share_e6(&vault(0, 0)).unwrap(), 1_000_000);
        // NAV zieht die offene Exposure ab: 1250 owned − 400 offen = 850 je 1000 Anteile ⇒ 0,85
        let mut v = vault(1_250_000_000, 1_000_000_000);
        track_exposure(&mut v, 0, 400_000_000).unwrap();
        assert_eq!(nav(&v), 850_000_000);
        assert_eq!(nav_per_share_e6(&v).unwrap(), 850_000);
        track_exposure(&mut v, 400_000_000, 150_000_000).unwrap();
        assert_eq!(v.open_exposure_usd, 150_000_000);
        track_exposure(&mut v, 150_000_000, 0).unwrap();
        assert_eq!(nav(&v), 1_250_000_000);
    }

    #[test]
    fn exposure_is_worst_case_plus_paid() {
        let mut m = Market {
            battle_id: 1, creator_a: 1, creator_b: 2, status: 0, curve_type: 0, winner: 0, halted: false, bump: 0,
            l0: 0, l: 0, r_a: 0, r_b: 0, p_model_bps: 0, p_pool_bps: 0, tick_id: 0, tau_s: 0, duration_s: 0,
            start_ms: 0, end_ms: 0, shares_out_a: 190_909_090, shares_out_b: 0, collateral_in: 99_000_000,
            cost_basis_total: 99_000_000, e_max: 400_000_000, house_paid: 0, score_a: 0, score_b: 0,
            opened_ts: 0, finalized_ts: 0, house_pnl: 0, void_reason: 0, creator_fees_a: 0, creator_fees_b: 0, creators_credited: false, _padding: [0; 46],
        };
        assert_eq!(exposure(&m), 91_909_090);
        m.house_paid = 50_000_000;
        m.collateral_in = 0;
        // Haftung A = 190,9; Refund-Lücke = 99; plus schon gezahlt 50
        assert_eq!(exposure(&m), 240_909_090);
    }

    #[test]
    fn fee_split_three_ways_creator_and_protocol_floor_rest_lp() {
        // 1,2 tUSDC Gebühr: Creator 25 % = 300 000, Protokoll 16,67 % = 200 040 (floor), LPs Rest = 699 960
        let mut c = cfg(1_667);
        c.creator_fee_share_bps = 2_500;
        let mut v = vault(1_000_000_000, 1_000_000_000);
        let s = book_fee(&mut v, &c, 1_200_000).unwrap();
        assert_eq!((s.creator, s.protocol, s.lp), (300_000, 200_040, 699_960));
        assert_eq!(s.creator + s.protocol + s.lp, 1_200_000);
        // ohne Creator-Anteil wie bisher
        let s0 = book_fee(&mut v, &cfg(2_000), 1_000_000).unwrap();
        assert_eq!((s0.creator, s0.protocol, s0.lp), (0, 200_000, 800_000));
    }
}
