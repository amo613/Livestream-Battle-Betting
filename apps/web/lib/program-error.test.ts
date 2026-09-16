import { describe, expect, it } from 'vitest';
import { programFailureOf } from './program-error.ts';

describe('programFailureOf', () => {
  it('Simulations-Log (web3.js SendTransactionError mit Log-Array) ⇒ Code und IDL-Text', () => {
    const err = Object.assign(new Error('Simulation failed. Message: … custom program error: 0x1785. Logs: […]'), {
      transactionLogs: ['Program log: Instruction: ClaimLpFees', 'Program log: AnchorError thrown in programs/battle/src/instructions/lp/claim_lp_fees.rs:38. Error Code: NothingToClaim. Error Number: 6021. Error Message: Nothing to claim.'],
    });
    expect(programFailureOf(err)).toEqual({ code: 'NothingToClaim', message: 'Nothing to claim' });
  });
  it('Trade-Log mit „Instruction: BuyWithTick“ verdeckt den Code nicht mehr', () => {
    const err = Object.assign(new Error('Simulation failed.'), { logs: ['Program log: Instruction: BuyWithTick', 'Program log: AnchorError thrown in programs/battle/src/instructions/user/mod.rs:23. Error Code: Paused. Error Number: 6001. Error Message: Protocol is paused.'] });
    expect(programFailureOf(err)).toEqual({ code: 'Paused', message: 'Protocol is paused' });
  });
  it('On-chain-Fehler aus confirmByPolling ({"Custom": N}) und Hex-Code ohne Log ⇒ über die IDL-Nummer', () => {
    expect(programFailureOf(new Error('Transaction failed on-chain: {"InstructionError":[1,{"Custom":6021}]}'))).toEqual({ code: 'NothingToClaim', message: 'Nothing to claim' });
    expect(programFailureOf(new Error('failed: custom program error: 0x1771'))).toEqual({ code: 'Paused', message: 'Protocol is paused' });
  });
  it('SPL-Token „insufficient funds“ ⇒ TokenInsufficientFunds; Netz- und Blockhash-Fehler ⇒ null', () => {
    expect(programFailureOf(Object.assign(new Error('Simulation failed.'), { logs: ['Program log: Instruction: DepositLp', 'Program log: Error: insufficient funds'] }))?.code).toBe('TokenInsufficientFunds');
    expect(programFailureOf(new Error('Blockhash expired before confirmation'))).toBeNull();
    expect(programFailureOf(new Error('fetch failed'))).toBeNull();
    expect(programFailureOf(new Error('Transaction failed on-chain: {"InstructionError":[0,{"Custom":1}]}'))).toBeNull(); // kein IDL-Code
  });
});
