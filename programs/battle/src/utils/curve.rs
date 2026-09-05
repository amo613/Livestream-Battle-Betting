//! Virtueller CPMM mit abnehmender Tiefe (PLAN.md §3.2). Byte-genauer Spiegel von
//! packages/domain/src/pricing/cpmm.ts — dieselben Formeln, dieselbe Rundung (Pool bevorzugt).
use anchor_lang::prelude::*;

use crate::constants::*;
use crate::errors::BattleError;
use crate::utils::math::*;

pub fn clamp_p(p: u128) -> u128 {
    p.clamp(P_MIN_BPS, P_MAX_BPS)
}

/// rA = √(l²·(1−p)/p), rB = ⌈l²/rA⌉ ⇒ rA·rB ≥ l².
pub fn reserves_for(l: u64, p_bps: u16) -> Result<(u128, u128)> {
    let p = clamp_p(p_bps as u128);
    let l2 = (l as u128).checked_mul(l as u128).ok_or(BattleError::MathOverflow)?;
    let r_a = isqrt(l2.checked_mul(BPS - p).ok_or(BattleError::MathOverflow)? / p);
    require!(r_a > 0, BattleError::MathOverflow);
    let r_b = ceil_div_u128(l2, r_a)?;
    Ok((r_a, r_b))
}

/// Preis der Seite A in bps.
pub fn price_a_bps(r_a: u128, r_b: u128) -> Result<u16> {
    let sum = r_a.checked_add(r_b).ok_or(BattleError::MathOverflow)?;
    require!(sum > 0, BattleError::MathOverflow);
    to_u16(r_b.checked_mul(BPS).ok_or(BattleError::MathOverflow)? / sum)
}

/// Kauf: net in die Gegenreserve; out = rX + c − ⌈k / rY'⌉. Liefert (out, rA', rB').
pub fn buy(r_a: u128, r_b: u128, side: u8, net: u64) -> Result<(u64, u128, u128)> {
    require!(net > 0, BattleError::InvalidParam);
    let k = r_a.checked_mul(r_b).ok_or(BattleError::MathOverflow)?;
    let c = net as u128;
    if side == SIDE_A {
        let nb = r_b.checked_add(c).ok_or(BattleError::MathOverflow)?;
        let na = ceil_div_u128(k, nb)?;
        let out = r_a.checked_add(c).ok_or(BattleError::MathOverflow)?.checked_sub(na).ok_or(BattleError::MathOverflow)?;
        Ok((to_u64(out)?, na, nb))
    } else {
        let na = r_a.checked_add(c).ok_or(BattleError::MathOverflow)?;
        let nb = ceil_div_u128(k, na)?;
        let out = r_b.checked_add(c).ok_or(BattleError::MathOverflow)?.checked_sub(nb).ok_or(BattleError::MathOverflow)?;
        Ok((to_u64(out)?, na, nb))
    }
}

/// Verkauf: (rX + s − c)(rY − c) = k, kleinere Wurzel; √ aufgerundet, c abgerundet. Liefert (c, rA', rB').
pub fn sell(r_a: u128, r_b: u128, side: u8, shares: u64) -> Result<(u64, u128, u128)> {
    require!(shares > 0, BattleError::InvalidParam);
    let k = r_a.checked_mul(r_b).ok_or(BattleError::MathOverflow)?;
    let (r_x, r_y) = if side == SIDE_A { (r_a, r_b) } else { (r_b, r_a) };
    let s = shares as u128;
    let sum = r_x.checked_add(s).ok_or(BattleError::MathOverflow)?.checked_add(r_y).ok_or(BattleError::MathOverflow)?;
    let prod = (r_x + s).checked_mul(r_y).ok_or(BattleError::MathOverflow)?.checked_sub(k).ok_or(BattleError::MathOverflow)?;
    let disc = sum
        .checked_mul(sum)
        .ok_or(BattleError::MathOverflow)?
        .checked_sub(prod.checked_mul(4).ok_or(BattleError::MathOverflow)?)
        .ok_or(BattleError::MathOverflow)?;
    let c = (sum - isqrt_ceil(disc)) / 2;
    require!(c > 0, BattleError::PayoutBelowMinimum);
    require!(c < r_y, BattleError::PoolDrained);
    let nx = r_x + s - c;
    let ny = r_y - c;
    let out = to_u64(c)?;
    Ok(if side == SIDE_A { (out, nx, ny) } else { (out, ny, nx) })
}

/// Gebühr in bps: base + ramp·((T−τ)/T)².
pub fn fee_bps(tau_s: u32, t_s: u32, base: u16, ramp: u16) -> u16 {
    let tau = tau_s.min(t_s) as u128;
    let t = t_s as u128;
    let e = t - tau;
    (base as u128 + (ramp as u128 * e * e) / (t * t)) as u16
}

/// Modellgewicht in bps.
pub fn w_bps(tau_s: u32, t_s: u32) -> u128 {
    if tau_s < MODEL_ONLY_TAU_S {
        return BPS;
    }
    let tau = tau_s.min(t_s) as u128;
    let t = t_s as u128;
    W0_BPS + ((BPS - W0_BPS) * (t - tau)) / t
}

pub fn p_target_bps(w: u128, p_model: u128, p_pool: u128) -> u128 {
    clamp_p((w * p_model + (BPS - w) * p_pool) / BPS)
}

/// L(τ) = L0·√(τ/T), nie unter L0/10.
pub fn l_of_tau(l0: u64, tau_s: u32, t_s: u32) -> Result<u64> {
    let tau = tau_s.min(t_s) as u128;
    let l0u = l0 as u128;
    let l = isqrt(l0u.checked_mul(l0u).ok_or(BattleError::MathOverflow)? * tau / t_s as u128);
    let floor = l0u / L_FLOOR_DIV;
    to_u64(l.max(floor))
}

/// Tick: neue Tiefe, Zielpreis, Reserven. Liefert (l, p_target, rA, rB).
pub fn apply_tick(l0: u64, tau_s: u32, t_s: u32, p_model_bps: u16, r_a: u128, r_b: u128) -> Result<(u64, u16, u128, u128)> {
    let l = l_of_tau(l0, tau_s, t_s)?;
    let p_pool = price_a_bps(r_a, r_b)? as u128;
    let p_target = p_target_bps(w_bps(tau_s, t_s), clamp_p(p_model_bps as u128), p_pool);
    let (na, nb) = reserves_for(l, p_target as u16)?;
    Ok((l, p_target as u16, na, nb))
}

/// Score-Sprung > 25 % des Gesamtscores in einem Tick.
pub fn is_score_jump(prev_a: u64, prev_b: u64, a: u64, b: u64) -> bool {
    let total = a as u128 + b as u128;
    if total == 0 {
        return false;
    }
    let lead_before = prev_a as i128 - prev_b as i128;
    let lead_after = a as i128 - b as i128;
    let jump = (lead_after - lead_before).unsigned_abs();
    jump * BPS > total * SCORE_JUMP_BPS
}

#[cfg(test)]
mod tests {
    use super::*;

    const L: u64 = 1_000_000_000;

    #[test]
    fn reserves_and_price_match_domain_tests() {
        assert_eq!(reserves_for(L, 5_000).unwrap(), (1_000_000_000, 1_000_000_000));
        assert_eq!(reserves_for(L, 8_000).unwrap(), (500_000_000, 2_000_000_000));
        assert_eq!(price_a_bps(500_000_000, 2_000_000_000).unwrap(), 8_000);
        for p in [100u16, 333, 1_234, 5_000, 7_777, 9_900] {
            let (a, b) = reserves_for(L, p).unwrap();
            assert!(a * b >= (L as u128) * (L as u128));
            let price = price_a_bps(a, b).unwrap();
            assert!(price + 1 >= p && price <= p + 1);
        }
        assert_eq!(price_a_bps(reserves_for(L, 0).unwrap().0, reserves_for(L, 0).unwrap().1).unwrap(), 100);
    }

    #[test]
    fn buy_matches_hand_calculation() {
        // rB' = 1.1e9, rA' = ⌈1e18/1.1e9⌉ = 909_090_910, out = 190_909_090, Preis 5475
        let (out, na, nb) = buy(L as u128, L as u128, SIDE_A, 100_000_000).unwrap();
        assert_eq!(out, 190_909_090);
        assert_eq!((na, nb), (909_090_910, 1_100_000_000));
        assert_eq!(price_a_bps(na, nb).unwrap(), 5_475);
        let (out_b, na2, nb2) = buy(L as u128, L as u128, SIDE_B, 100_000_000).unwrap();
        assert_eq!(out_b, out);
        assert_eq!((na2, nb2), (nb, na));
        assert_eq!(price_a_bps(na2, nb2).unwrap(), 4_524);
    }

    #[test]
    fn sell_back_returns_net_minus_rounding_and_keeps_invariant() {
        let (out, na, nb) = buy(L as u128, L as u128, SIDE_A, 100_000_000).unwrap();
        let (c, ra, rb) = sell(na, nb, SIDE_A, out).unwrap();
        assert_eq!(c, 99_999_999);
        assert!(ra * rb >= na * nb);
        assert_eq!(price_a_bps(ra, rb).unwrap(), 5_000);
        let (out_b, na_b, nb_b) = buy(L as u128, L as u128, SIDE_B, 100_000_000).unwrap();
        assert_eq!(sell(na_b, nb_b, SIDE_B, out_b).unwrap().0, 99_999_999);
    }

    #[test]
    fn pool_can_never_be_drained() {
        let (c, _, rb) = sell(L as u128, L as u128, SIDE_A, 1_000_000_000_000_000).unwrap();
        assert!(c < L);
        assert!(c > L * 99 / 100);
        assert!(rb > 0);
    }

    #[test]
    fn invariant_holds_over_random_sequence() {
        let (mut ra, mut rb) = reserves_for(L, 4_000).unwrap();
        let mut held: u64 = 0;
        let mut seed: u64 = 12345;
        let mut rnd = || {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            seed
        };
        for _ in 0..200 {
            let k = ra * rb;
            if held > 0 && rnd() % 2 == 0 {
                let part = (held / (1 + rnd() % 4)).max(1);
                let (_, a, b) = sell(ra, rb, SIDE_A, part).unwrap();
                ra = a;
                rb = b;
                held -= part;
            } else {
                let c = 1_000_000 + rnd() % 50_000_000;
                let (out, a, b) = buy(ra, rb, SIDE_A, c).unwrap();
                ra = a;
                rb = b;
                held += out;
            }
            assert!(ra * rb >= k);
        }
    }

    #[test]
    fn fee_weight_depth_and_target() {
        assert_eq!(fee_bps(301, 301, 100, 300), 100);
        assert_eq!(fee_bps(151, 301, 100, 300), 174);
        assert_eq!(fee_bps(0, 301, 100, 300), 400);
        assert_eq!(w_bps(301, 301), 5_000);
        assert_eq!(w_bps(100, 301), 8_338);
        assert_eq!(w_bps(14, 301), 10_000);
        assert_eq!(p_target_bps(8_338, 9_000, 5_475), 8_414);
        assert_eq!(p_target_bps(10_000, 10_000, 5_000), 9_900);
        assert_eq!(l_of_tau(L, 301, 301).unwrap(), L);
        assert_eq!(l_of_tau(L, 75, 301).unwrap(), 499_168_744);
        assert_eq!(l_of_tau(L, 1, 301).unwrap(), 100_000_000);
        let (na, nb) = buy(L as u128, L as u128, SIDE_A, 100_000_000).map(|(_, a, b)| (a, b)).unwrap();
        let (l, pt, ra, rb) = apply_tick(L, 100, 301, 9_000, na, nb).unwrap();
        // L(100) = 1e9·√(100/301) = 576_390_417 (Integer-Wurzel, identisch zur TS-Referenz lOfTau)
        assert_eq!(l, 576_390_417);
        assert_eq!(pt, 8_414);
        let p = price_a_bps(ra, rb).unwrap();
        assert!((8_413..=8_415).contains(&p));
        assert!(ra * rb >= (l as u128) * (l as u128));
        assert_eq!(apply_tick(L, 10, 301, 9_000, na, nb).unwrap().1, 9_000);
    }

    #[test]
    fn score_jump_threshold() {
        assert!(!is_score_jump(100, 100, 100, 100));
        assert!(is_score_jump(100, 100, 170, 100));
        assert!(!is_score_jump(100, 100, 160, 100));
        assert!(!is_score_jump(0, 0, 0, 0));
    }
}
