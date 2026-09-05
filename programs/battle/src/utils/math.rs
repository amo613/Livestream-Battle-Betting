//! Fixed-Point-Helfer: u128-Zwischenwerte, explizite Rundung, geprüfte Rückkonversion.
use anchor_lang::prelude::*;

use crate::constants::BPS;
use crate::errors::BattleError;

pub fn to_u64(v: u128) -> Result<u64> {
    u64::try_from(v).map_err(|_| error!(BattleError::MathOverflow))
}

pub fn to_u16(v: u128) -> Result<u16> {
    u16::try_from(v).map_err(|_| error!(BattleError::MathOverflow))
}

pub fn mul_div_floor(a: u64, b: u128, c: u128) -> Result<u64> {
    require!(c > 0, BattleError::MathOverflow);
    to_u64((a as u128).checked_mul(b).ok_or(BattleError::MathOverflow)? / c)
}

pub fn mul_div_ceil(a: u64, b: u128, c: u128) -> Result<u64> {
    require!(c > 0, BattleError::MathOverflow);
    let prod = (a as u128).checked_mul(b).ok_or(BattleError::MathOverflow)?;
    to_u64(prod / c + if prod % c == 0 { 0 } else { 1 })
}

/// bp-Anteil, aufgerundet (Trader zahlt auf).
pub fn bps_ceil(amount: u64, bps: u16) -> Result<u64> {
    mul_div_ceil(amount, bps as u128, BPS)
}

/// bp-Anteil, abgerundet.
pub fn bps_floor(amount: u64, bps: u16) -> Result<u64> {
    mul_div_floor(amount, bps as u128, BPS)
}

pub fn add_u64(a: u64, b: u64) -> Result<u64> {
    a.checked_add(b).ok_or_else(|| error!(BattleError::MathOverflow))
}

pub fn sub_u64(a: u64, b: u64) -> Result<u64> {
    a.checked_sub(b).ok_or_else(|| error!(BattleError::MathOverflow))
}

pub fn add_i64(a: i64, b: i64) -> Result<i64> {
    a.checked_add(b).ok_or_else(|| error!(BattleError::MathOverflow))
}

pub fn ceil_div_u128(a: u128, b: u128) -> Result<u128> {
    require!(b > 0, BattleError::MathOverflow);
    Ok(a / b + if a % b == 0 { 0 } else { 1 })
}

/// Ganzzahlige Quadratwurzel (floor), Newton — deterministisch, ohne Fließkomma.
pub fn isqrt(n: u128) -> u128 {
    if n < 2 {
        return n;
    }
    // Startwert: 2^(bits/2), garantiert ≥ √n
    let bits = 128 - n.leading_zeros();
    let mut x: u128 = 1u128 << ((bits + 1) / 2);
    loop {
        let y = (x + n / x) >> 1;
        if y >= x {
            return x;
        }
        x = y;
    }
}

/// Kleinstes x mit x² ≥ n.
pub fn isqrt_ceil(n: u128) -> u128 {
    let f = isqrt(n);
    if f * f == n {
        f
    } else {
        f + 1
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rounding() {
        assert_eq!(mul_div_floor(10, 1, 3).unwrap(), 3);
        assert_eq!(mul_div_ceil(10, 1, 3).unwrap(), 4);
        assert_eq!(bps_ceil(100_000_000, 100).unwrap(), 1_000_000);
        assert_eq!(bps_ceil(999, 174).unwrap(), 18);
        assert_eq!(bps_floor(3, 2000).unwrap(), 0);
    }

    #[test]
    fn sqrt_exact_and_floor_beyond_u64() {
        assert_eq!(isqrt(0), 0);
        assert_eq!(isqrt(1), 1);
        assert_eq!(isqrt(15), 3);
        assert_eq!(isqrt(16), 4);
        assert_eq!(isqrt(10u128.pow(36)), 10u128.pow(18));
        assert_eq!(isqrt(10u128.pow(36) - 1), 10u128.pow(18) - 1);
        assert_eq!(isqrt(4_000_000_004_000_000_001), 2_000_000_001);
        assert_eq!(isqrt(4_000_000_004_000_000_000), 2_000_000_000);
        assert_eq!(isqrt_ceil(4_000_000_004_000_000_000), 2_000_000_001);
        assert_eq!(isqrt_ceil(16), 4);
    }
}
