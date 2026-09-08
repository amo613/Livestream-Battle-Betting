//! Prüfung des signierten Oracle-Ticks (PLAN.md §13): die Transaktion trägt direkt vor buy/sell eine Instruction
//! des Ed25519-Programms über die Tick-Bytes. Das Programm liest sie über die Instructions-Sysvar und prüft
//! Programm-ID, Layout, Signer und Nachricht. Die Signatur selbst hat die Runtime schon verifiziert (sonst wäre
//! die Transaktion gescheitert), hier wird nur geprüft, dass sie zu GENAU diesem Tick und diesem Keeper gehört.
use anchor_lang::prelude::*;
use solana_instructions_sysvar::{load_current_index_checked, load_instruction_at_checked};
use solana_sdk_ids::ed25519_program;

use crate::constants::TICK_DOMAIN;
use crate::errors::BattleError;
use crate::state::SignedTick;

/// Layout von web3.js `Ed25519Program.createInstructionWithPublicKey` mit einer Signatur:
/// [num_signatures u8][padding u8][7 × u16 Offsets][pubkey 32][signature 64][message …], Instruction-Index 0xffff = „diese“.
const HEADER_LEN: usize = 16;
const PUBKEY_OFFSET: usize = HEADER_LEN;
const SIGNATURE_OFFSET: usize = PUBKEY_OFFSET + 32;
const MESSAGE_OFFSET: usize = SIGNATURE_OFFSET + 64;
const SAME_INSTRUCTION: u16 = u16::MAX;

/// Nachricht, die der Keeper signiert: Domain-Präfix + Borsh(SignedTick). Byte-gleich mit `encodeTickMessage` (TypeScript).
pub fn tick_message(tick: &SignedTick) -> Result<Vec<u8>> {
    let mut msg = Vec::with_capacity(TICK_DOMAIN.len() + SignedTick::LEN);
    msg.extend_from_slice(TICK_DOMAIN);
    tick.serialize(&mut msg)?;
    Ok(msg)
}

fn u16_at(data: &[u8], at: usize) -> u16 {
    u16::from_le_bytes([data[at], data[at + 1]])
}

/// Die Instruction unmittelbar vor der aktuellen muss die Ed25519-Prüfung genau dieses Ticks durch `keeper` sein.
pub fn verify_signed_tick(instructions_sysvar: &AccountInfo, keeper: &Pubkey, tick: &SignedTick) -> Result<()> {
    let current = load_current_index_checked(instructions_sysvar)? as usize;
    require!(current > 0, BattleError::InvalidTickSignature);
    let ix = load_instruction_at_checked(current - 1, instructions_sysvar)?;
    require!(ix.program_id.to_bytes() == ed25519_program::ID.to_bytes(), BattleError::InvalidTickSignature);
    let expected = tick_message(tick)?;
    let data = &ix.data;
    require!(data.len() == MESSAGE_OFFSET + expected.len(), BattleError::InvalidTickSignature);
    require!(data[0] == 1, BattleError::InvalidTickSignature);
    require!(u16_at(data, 2) as usize == SIGNATURE_OFFSET, BattleError::InvalidTickSignature);
    require!(u16_at(data, 4) == SAME_INSTRUCTION, BattleError::InvalidTickSignature);
    require!(u16_at(data, 6) as usize == PUBKEY_OFFSET, BattleError::InvalidTickSignature);
    require!(u16_at(data, 8) == SAME_INSTRUCTION, BattleError::InvalidTickSignature);
    require!(u16_at(data, 10) as usize == MESSAGE_OFFSET, BattleError::InvalidTickSignature);
    require!(u16_at(data, 12) as usize == expected.len(), BattleError::InvalidTickSignature);
    require!(u16_at(data, 14) == SAME_INSTRUCTION, BattleError::InvalidTickSignature);
    require!(data[PUBKEY_OFFSET..SIGNATURE_OFFSET] == keeper.to_bytes(), BattleError::InvalidTickSignature);
    require!(data[MESSAGE_OFFSET..] == expected[..], BattleError::InvalidTickSignature);
    Ok(())
}
