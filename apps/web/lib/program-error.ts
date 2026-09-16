// Programmfehler einmal am Server in Code und Text übersetzen (Review 15.09.2026). Quellen: Simulations-Log der
// web3.js SendTransactionError (Anchor-Zeile „Error Code: X. Error Number: N. Error Message: M.“), der On-chain-Fehler aus
// confirmByPolling ({"Custom": N}) und der SPL-Token-Log bei zu wenig tUSDC. Die Namen kommen aus der IDL, die Web-App
// entscheidet danach nur noch über den Code, welchen Satz sie zeigt (features/trade/execute.ts).
import { BATTLE_IDL } from '@cbm/domain/program/constants';

export interface ProgramFailure {
  /** IDL-Name (z. B. NothingToClaim) oder TokenInsufficientFunds */
  code: string;
  message: string;
}

const byNumber = new Map(BATTLE_IDL.errors.map((e) => [e.code, e]));
const byName = new Map(BATTLE_IDL.errors.map((e) => [e.name, e]));

const fromLogs = (logs: string[]): ProgramFailure | null => {
  for (const line of logs) {
    const m = /Error Code: (\w+)\. Error Number: (\d+)\. Error Message: (.*?)\.?$/.exec(line);
    if (m) return { code: m[1]!, message: byName.get(m[1]!)?.msg ?? m[3]! };
    if (/Error: insufficient funds/.test(line)) return { code: 'TokenInsufficientFunds', message: 'Not enough tUSDC in the wallet' };
  }
  return null;
};

/** null, wenn der Fehler kein Programmfehler ist (Netz, Blockhash, Bestätigung); der Aufrufer wirft dann weiter. */
export const programFailureOf = (err: unknown): ProgramFailure | null => {
  const e = err as { transactionLogs?: string[]; logs?: string[]; message?: string } | null;
  const logs = e?.transactionLogs ?? e?.logs;
  if (Array.isArray(logs)) {
    const f = fromLogs(logs);
    if (f) return f;
  }
  const message = typeof e?.message === 'string' ? e.message : String(err);
  const byCode = /Error Code: (\w+)\./.exec(message);
  if (byCode) return { code: byCode[1]!, message: byName.get(byCode[1]!)?.msg ?? byCode[1]! };
  const custom = /"Custom":\s*(\d+)/.exec(message) ?? /custom program error: 0x([0-9a-f]+)/i.exec(message);
  if (custom) {
    const n = custom[0].startsWith('"Custom"') ? Number(custom[1]) : parseInt(custom[1]!, 16);
    const idl = byNumber.get(n);
    if (idl) return { code: idl.name, message: idl.msg };
  }
  if (/Error: insufficient funds/.test(message)) return { code: 'TokenInsufficientFunds', message: 'Not enough tUSDC in the wallet' };
  return null;
};
