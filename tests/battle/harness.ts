// LiteSVM-Harness (Muster aus Solana-Stock-Comparison): das gebaute Programm läuft in-process
// mit deterministischer Uhr, Transaktionen werden mit web3.js v1 gebaut und für LiteSVM adaptiert.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ACCOUNT_SIZE, AccountLayout, MINT_SIZE, MintLayout, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from '@solana/spl-token';
import type { Address, Lamports } from '@solana/kit';
import { ComputeBudgetProgram, Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, Transaction, type TransactionInstruction } from '@solana/web3.js';
import { FailedTransactionMetadata, LiteSVM } from 'litesvm';
import { BATTLE_IDL, BATTLE_PROGRAM_ID, big, bn, createBattleProgram, type BattleProgram } from '../../packages/domain/src/program/client.ts';

export { big, bn };

const SO_PATH = fileURLToPath(new URL('../../target/deploy/battle.so', import.meta.url));
const addr = (k: PublicKey) => k.toBase58() as Address;

export const START_TS = 1_800_000_000;

export class Harness {
  readonly svm: LiteSVM;
  readonly payer: Keypair;
  readonly program: BattleProgram;
  readonly usdcMint: Keypair;

  constructor() {
    if (!existsSync(SO_PATH)) throw new Error(`Programm nicht gebaut: ${SO_PATH} fehlt — erst \`anchor build\` (DEPLOY.md)`);
    this.svm = new LiteSVM();
    this.svm.addProgramFromFile(addr(BATTLE_PROGRAM_ID), SO_PATH);
    this.payer = Keypair.generate();
    this.airdrop(this.payer.publicKey, 1_000);
    this.program = createBattleProgram(new Connection('http://127.0.0.1:8899'), this.payer);
    this.setClock(START_TS);
    this.usdcMint = Keypair.generate();
    const mintData = Buffer.alloc(MINT_SIZE);
    MintLayout.encode(
      { mintAuthorityOption: 1, mintAuthority: this.payer.publicKey, supply: 0n, decimals: 6, isInitialized: true, freezeAuthorityOption: 0, freezeAuthority: PublicKey.default },
      mintData,
    );
    this.setAccount(this.usdcMint.publicKey, MINT_SIZE, TOKEN_PROGRAM_ID, mintData);
  }

  now(): number {
    return Number(this.svm.getClock().unixTimestamp);
  }

  setClock(unixTs: number) {
    const clock = this.svm.getClock();
    clock.unixTimestamp = BigInt(unixTs);
    this.svm.setClock(clock);
  }

  warp(seconds: number) {
    this.setClock(this.now() + seconds);
  }

  airdrop(to: PublicKey, sol: number) {
    this.svm.airdrop(addr(to), BigInt(Math.round(sol * LAMPORTS_PER_SOL)) as Lamports);
  }

  private setAccount(address: PublicKey, size: number, owner: PublicKey, data: Buffer) {
    this.svm.setAccount({
      address: addr(address),
      lamports: this.svm.minimumBalanceForRentExemption(BigInt(size)) as Lamports,
      data: new Uint8Array(data),
      programAddress: addr(owner),
      executable: false,
      space: BigInt(size),
    });
  }

  /** Neuer Nutzer mit SOL + tUSDC-ATA. */
  user(usdc: number): { keypair: Keypair; usdc: PublicKey } {
    const keypair = Keypair.generate();
    this.airdrop(keypair.publicKey, 10);
    return { keypair, usdc: this.tokenAccount(keypair.publicKey, BigInt(usdc) * 1_000_000n) };
  }

  tokenAccount(owner: PublicKey, amount: bigint): PublicKey {
    const address = getAssociatedTokenAddressSync(this.usdcMint.publicKey, owner, true);
    const data = Buffer.alloc(ACCOUNT_SIZE);
    AccountLayout.encode(
      {
        mint: this.usdcMint.publicKey,
        owner,
        amount,
        delegateOption: 0,
        delegate: PublicKey.default,
        state: 1,
        isNativeOption: 0,
        isNative: 0n,
        delegatedAmount: 0n,
        closeAuthorityOption: 0,
        closeAuthority: PublicKey.default,
      },
      data,
    );
    this.setAccount(address, ACCOUNT_SIZE, TOKEN_PROGRAM_ID, data);
    return address;
  }

  tokenBalance(tokenAccount: PublicKey): bigint {
    const acc = this.svm.getAccount(addr(tokenAccount));
    if (!acc.exists) return 0n;
    return AccountLayout.decode(Buffer.from(acc.data)).amount;
  }

  exists(address: PublicKey): boolean {
    const acc = this.svm.getAccount(addr(address));
    return acc.exists && acc.data.length > 0 && acc.lamports > 0n;
  }

  account<T = Record<string, unknown>>(name: string, address: PublicKey): T {
    const acc = this.svm.getAccount(addr(address));
    if (!acc.exists) throw new Error(`${name} ${address.toBase58()} existiert nicht`);
    return this.program.coder.accounts.decode(name, Buffer.from(acc.data)) as T;
  }

  accountsOf<T = Record<string, unknown>>(name: string): T[] {
    const entry = BATTLE_IDL.accounts.find((a) => a.name.toLowerCase() === name.toLowerCase());
    if (!entry) throw new Error(`unbekannter Account-Typ ${name}`);
    const want = Buffer.from(entry.discriminator);
    return this.svm
      .getProgramAccounts(addr(BATTLE_PROGRAM_ID))
      .filter((a) => Buffer.from(a.data.subarray(0, 8)).equals(want))
      .map((a) => this.program.coder.accounts.decode(name, Buffer.from(a.data)) as T);
  }

  /** Signiert (erster Signer zahlt) und führt aus; wirft mit Logs bei Fehler. */
  send(ixs: TransactionInstruction[], signers: [Keypair, ...Keypair[]]): string[] {
    this.svm.expireBlockhash();
    const tx = new Transaction();
    tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ...ixs);
    tx.recentBlockhash = this.svm.latestBlockhash();
    tx.feePayer = signers[0].publicKey;
    tx.sign(...signers);
    const kitTx = {
      messageBytes: new Uint8Array(tx.serializeMessage()),
      signatures: Object.fromEntries(tx.signatures.map((s) => [s.publicKey.toBase58(), s.signature ? new Uint8Array(s.signature) : null])),
    };
    const result = this.svm.sendTransaction(kitTx as never);
    if (result instanceof FailedTransactionMetadata) {
      throw new Error(`tx failed: ${result.err()}\n${result.meta().logs().join('\n')}`);
    }
    return result.logs();
  }

  /** Compute Units der letzten Transaktion aus den Logs (Zeile „consumed N of M“). */
  static cuFromLogs(logs: string[]): number {
    for (const l of logs) {
      const m = /consumed (\d+) of \d+ compute units/.exec(l);
      if (m && l.includes(BATTLE_PROGRAM_ID.toBase58())) return Number(m[1]);
    }
    return -1;
  }

  expectError(code: string, run: () => unknown) {
    try {
      run();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes(`Error Code: ${code}.`)) return;
      throw new Error(`erwartet ${code}, bekommen:\n${msg}`);
    }
    throw new Error(`erwartet Fehler ${code}, aber die Transaktion war erfolgreich`);
  }
}
