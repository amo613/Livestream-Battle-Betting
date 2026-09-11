// Programm-Client (Anchor 1.x): Programm-ID, PDAs, Program-Instanz und Instruktions-Builder.
// EINE Quelle für Engine (Keeper), Web-Server (Tx bauen), Scripts (Bootstrap) und LiteSVM-Tests.
// Nur serverseitig importieren; Client-Komponenten nehmen `constants.ts`.
import * as anchorModule from '@anchor-lang/core';
import type { Program as ProgramType } from '@anchor-lang/core';
import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import { Keypair, PublicKey, SYSVAR_INSTRUCTIONS_PUBKEY, SystemProgram, type Connection, type TransactionInstruction } from '@solana/web3.js';
import type { SignedTickFields } from './signed-tick.ts';
import { BATTLE_IDL } from './constants.ts';
import type { Battle } from './types.ts';

export * from './constants.ts';

// ponytail: @anchor-lang/core hat keine `exports`-Map — Node-ESM (tsx, Vitest) lädt den CJS-Build
// nur als `default`, Webpack den ESM-Build mit Named Exports und ohne `Wallet`. Beide Formen
// auflösen; Next lädt das Paket serverseitig nativ (`serverExternalPackages`). Upgrade: sobald das
// Paket eine `exports`-Map hat, Named-Imports.
type AnchorModule = typeof anchorModule;
const anchor: AnchorModule = (anchorModule as AnchorModule & { default?: AnchorModule }).default ?? anchorModule;
const { AnchorProvider, BN, BorshCoder, EventParser, Program, Wallet, convertIdlToCamelCase } = anchor;

export const BATTLE_PROGRAM_ID = new PublicKey(BATTLE_IDL.address);
export const TOKEN_PROGRAM_ID = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');

export interface BattleEvent {
  name: string;
  data: Record<string, unknown>;
}

let _eventParser: InstanceType<typeof EventParser> | undefined;
export const parseBattleEvents = (logs: string[]): BattleEvent[] => {
  _eventParser ??= new EventParser(BATTLE_PROGRAM_ID, new BorshCoder(convertIdlToCamelCase(BATTLE_IDL as Battle)));
  return [..._eventParser.parseLogs(logs)].map((e) => ({ name: e.name, data: e.data as Record<string, unknown> }));
};

const seed = (s: string) => Buffer.from(s);
const pda = (seeds: (Buffer | Uint8Array)[]) => PublicKey.findProgramAddressSync(seeds, BATTLE_PROGRAM_ID)[0];
const u64le = (v: bigint) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(v);
  return b;
};

export const configPda = () => pda([seed('config')]);
export const lpVaultPda = () => pda([seed('lp_vault')]);
export const liquidityVaultPda = () => pda([seed('vault_liquidity')]);
export const collateralVaultPda = () => pda([seed('vault_collateral')]);
export const feeVaultPda = () => pda([seed('vault_fees')]);
export const lpPositionPda = (owner: PublicKey) => pda([seed('lp_position'), owner.toBuffer()]);
export const marketPda = (battleId: bigint) => pda([seed('market'), u64le(battleId)]);
export const positionPda = (market: PublicKey, owner: PublicKey) => pda([seed('position'), market.toBuffer(), owner.toBuffer()]);
export const sessionPda = (owner: PublicKey, sessionKey: PublicKey) => pda([seed('session'), owner.toBuffer(), sessionKey.toBuffer()]);
/** Creator-Beteiligung (PLAN §14): Konto und Token-Konto je TikTok-User-ID. */
export const creatorPda = (tiktokUserId: bigint) => pda([seed('creator'), u64le(tiktokUserId)]);
export const creatorVaultPda = (tiktokUserId: bigint) => pda([seed('creator_vault'), u64le(tiktokUserId)]);

/** bigint/number → Anchor-BN (u64/i64/u128). */
export const bn = (v: bigint | number) => new BN(v.toString());
export const big = (v: { toString(): string }): bigint => BigInt(v.toString());

export type BattleProgram = ProgramType<Battle>;

/** Programm-Client. `.rpc()` wird nie benutzt (Polling-Regel, DEPLOY.md); wir bauen nur Instruktionen. */
export const createBattleProgram = (connection: Connection, signer?: Keypair): BattleProgram => {
  const provider = new AnchorProvider(connection, new Wallet(signer ?? Keypair.generate()), { commitment: 'confirmed' });
  return new Program(BATTLE_IDL as Battle, provider) as BattleProgram;
};

/** Die Vault-Token-Konten, die buy/sell/resolve/void brauchen. */
export const vaultAccounts = (treasuryUsdc: PublicKey) => ({
  collateralVault: collateralVaultPda(),
  liquidityVault: liquidityVaultPda(),
  feeVault: feeVaultPda(),
  treasuryUsdc,
  tokenProgram: TOKEN_PROGRAM_ID,
});

export interface TradeAccounts {
  authority: PublicKey; // Owner oder Session-Key
  owner: PublicKey;
  session: PublicKey | null; // Session-PDA oder null
  ownerUsdc: PublicKey;
  treasuryUsdc: PublicKey;
}

export const buyIx = (
  program: BattleProgram,
  battleId: bigint,
  a: TradeAccounts,
  side: 1 | 2,
  gross: bigint,
  minSharesOut: bigint,
  tickId: bigint,
): Promise<TransactionInstruction> => {
  const market = marketPda(battleId);
  return program.methods
    .buy(side, bn(gross), bn(minSharesOut), bn(tickId))
    .accountsStrict({
      authority: a.authority,
      owner: a.owner,
      session: a.session,
      config: configPda(),
      lpVault: lpVaultPda(),
      market,
      position: positionPda(market, a.owner),
      ownerUsdc: a.ownerUsdc,
      ...vaultAccounts(a.treasuryUsdc),
      systemProgram: SystemProgram.programId,
    })
    .instruction();
};

export const sellIx = (
  program: BattleProgram,
  battleId: bigint,
  a: TradeAccounts,
  side: 1 | 2,
  shares: bigint,
  minAmountOut: bigint,
  tickId: bigint,
): Promise<TransactionInstruction> => {
  const market = marketPda(battleId);
  return program.methods
    .sell(side, bn(shares), bn(minAmountOut), bn(tickId))
    .accountsStrict({
      authority: a.authority,
      owner: a.owner,
      session: a.session,
      config: configPda(),
      lpVault: lpVaultPda(),
      market,
      position: positionPda(market, a.owner),
      ownerUsdc: a.ownerUsdc,
      ...vaultAccounts(a.treasuryUsdc),
    })
    .instruction();
};

/** SignedTick als Anchor-Argument (bigint → BN). */
const signedTickArg = (t: SignedTickFields) => ({ battleId: bn(t.battleId), tickId: bn(t.tickId), issuedTs: bn(BigInt(t.issuedTs)), tauS: t.tauS, scoreA: bn(t.scoreA), scoreB: bn(t.scoreB), pModelBps: t.pModelBps });

const tradeWithTickAccounts = (battleId: bigint, a: TradeAccounts) => {
  const market = marketPda(battleId);
  return {
    authority: a.authority,
    owner: a.owner,
    session: a.session,
    config: configPda(),
    lpVault: lpVaultPda(),
    market,
    position: positionPda(market, a.owner),
    ownerUsdc: a.ownerUsdc,
    ...vaultAccounts(a.treasuryUsdc),
  };
};

/** Kauf mit signiertem Tick (PLAN.md §13); die Ed25519-Instruction (signedTickIx) muss direkt davor stehen. */
export const buyWithTickIx = (program: BattleProgram, battleId: bigint, a: TradeAccounts, side: 1 | 2, gross: bigint, minSharesOut: bigint, tick: SignedTickFields): Promise<TransactionInstruction> =>
  program.methods
    .buyWithTick(side, bn(gross), bn(minSharesOut), signedTickArg(tick))
    .accountsStrict({ trade: { ...tradeWithTickAccounts(battleId, a), systemProgram: SystemProgram.programId }, instructionsSysvar: SYSVAR_INSTRUCTIONS_PUBKEY })
    .instruction();

export const sellWithTickIx = (program: BattleProgram, battleId: bigint, a: TradeAccounts, side: 1 | 2, shares: bigint, minAmountOut: bigint, tick: SignedTickFields): Promise<TransactionInstruction> =>
  program.methods
    .sellWithTick(side, bn(shares), bn(minAmountOut), signedTickArg(tick))
    .accountsStrict({ trade: tradeWithTickAccounts(battleId, a), instructionsSysvar: SYSVAR_INSTRUCTIONS_PUBKEY })
    .instruction();

/** rentPayer = position.rent_payer (Owner oder Session-Key): dorthin geht die Rent beim Schließen. */
export const claimIx = (program: BattleProgram, battleId: bigint, cranker: PublicKey, owner: PublicKey, ownerUsdc: PublicKey, rentPayer: PublicKey): Promise<TransactionInstruction> => {
  const market = marketPda(battleId);
  return program.methods
    .claim()
    .accountsStrict({
      cranker,
      owner,
      rentPayer,
      config: configPda(),
      lpVault: lpVaultPda(),
      market,
      position: positionPda(market, owner),
      ownerUsdc,
      collateralVault: collateralVaultPda(),
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .instruction();
};

export const createSessionIx = (program: BattleProgram, owner: PublicKey, sessionKey: PublicKey, expiresTs: number, maxSpend: bigint) =>
  program.methods
    .createSession(bn(expiresTs), bn(maxSpend))
    .accountsStrict({ owner, sessionKey, session: sessionPda(owner, sessionKey), systemProgram: SystemProgram.programId })
    .instruction();

export const revokeSessionIx = (program: BattleProgram, owner: PublicKey, sessionKey: PublicKey) =>
  program.methods.revokeSession().accountsStrict({ owner, session: sessionPda(owner, sessionKey) }).instruction();

export const depositLpIx = (program: BattleProgram, depositor: PublicKey, depositorUsdc: PublicKey, amount: bigint, minSharesOut: bigint) =>
  program.methods
    .depositLp(bn(amount), bn(minSharesOut))
    .accountsStrict({
      depositor,
      config: configPda(),
      lpVault: lpVaultPda(),
      lpPosition: lpPositionPda(depositor),
      liquidityVault: liquidityVaultPda(),
      feeVault: feeVaultPda(),
      depositorUsdc,
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .instruction();

export const withdrawLpIx = (program: BattleProgram, owner: PublicKey, ownerUsdc: PublicKey, shares: bigint, minAmountOut: bigint) =>
  program.methods
    .withdrawLp(bn(shares), bn(minAmountOut))
    .accountsStrict({
      owner,
      config: configPda(),
      lpVault: lpVaultPda(),
      lpPosition: lpPositionPda(owner),
      liquidityVault: liquidityVaultPda(),
      feeVault: feeVaultPda(),
      ownerUsdc,
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .instruction();

export const claimLpFeesIx = (program: BattleProgram, owner: PublicKey, ownerUsdc: PublicKey) =>
  program.methods
    .claimLpFees()
    .accountsStrict({
      owner,
      config: configPda(),
      lpVault: lpVaultPda(),
      lpPosition: lpPositionPda(owner),
      feeVault: feeVaultPda(),
      ownerUsdc,
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .instruction();

export interface OpenMarketArgs {
  battleId: bigint;
  creatorA: bigint;
  creatorB: bigint;
  p0Bps: number;
  l0: bigint;
  durationS: number;
  startMs: number;
  tauS: number;
}

export const openMarketIx = (program: BattleProgram, keeper: PublicKey, a: OpenMarketArgs) =>
  program.methods
    .openMarket({
      battleId: bn(a.battleId),
      creatorA: bn(a.creatorA),
      creatorB: bn(a.creatorB),
      p0Bps: a.p0Bps,
      l0: bn(a.l0),
      durationS: a.durationS,
      startMs: bn(a.startMs),
      tauS: a.tauS,
    })
    .accountsStrict({ keeper, config: configPda(), lpVault: lpVaultPda(), market: marketPda(a.battleId), systemProgram: SystemProgram.programId })
    .instruction();

export interface TickArgs {
  scoreA: bigint;
  scoreB: bigint;
  tauS: number;
  pModelBps: number;
  tickId: bigint;
}

export const postTickIx = (program: BattleProgram, keeper: PublicKey, battleId: bigint, t: TickArgs) =>
  program.methods
    .postTick({ scoreA: bn(t.scoreA), scoreB: bn(t.scoreB), tauS: t.tauS, pModelBps: t.pModelBps, tickId: bn(t.tickId) })
    .accountsStrict({ keeper, config: configPda(), market: marketPda(battleId) })
    .instruction();

export const setHaltIx = (program: BattleProgram, authority: PublicKey, battleId: bigint, halted: boolean) =>
  program.methods.setHalt(halted).accountsStrict({ authority, config: configPda(), market: marketPda(battleId) }).instruction();

export const resolveIx = (program: BattleProgram, keeper: PublicKey, battleId: bigint, winner: 1 | 2, scoreA: bigint, scoreB: bigint, endMs: number) =>
  program.methods
    .resolve(winner, bn(scoreA), bn(scoreB), bn(endMs))
    .accountsStrict({
      keeper,
      config: configPda(),
      lpVault: lpVaultPda(),
      market: marketPda(battleId),
      liquidityVault: liquidityVaultPda(),
      collateralVault: collateralVaultPda(),
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .instruction();

export const voidMarketIx = (program: BattleProgram, keeper: PublicKey, battleId: bigint, reason: number) =>
  program.methods
    .voidMarket(reason)
    .accountsStrict({
      keeper,
      config: configPda(),
      lpVault: lpVaultPda(),
      market: marketPda(battleId),
      liquidityVault: liquidityVaultPda(),
      collateralVault: collateralVaultPda(),
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .instruction();

// ---- Creator-Beteiligung (PLAN §14) ---------------------------------------------------------

/** Keeper: Creator-Anteile eines abgeschlossenen Markts in die beiden Creator-Konten überweisen (idempotent). */
export const creditCreatorsIx = (program: BattleProgram, keeper: PublicKey, battleId: bigint, creatorA: bigint, creatorB: bigint, usdcMint: PublicKey) =>
  program.methods
    .creditCreators()
    .accountsStrict({
      keeper,
      config: configPda(),
      lpVault: lpVaultPda(),
      market: marketPda(battleId),
      usdcMint,
      collateralVault: collateralVaultPda(),
      creatorA: creatorPda(creatorA),
      creatorAVault: creatorVaultPda(creatorA),
      creatorB: creatorPda(creatorB),
      creatorBVault: creatorVaultPda(creatorB),
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .instruction();

/** Keeper oder Admin: Besitzer-Wallet nach der Bio-Verifikation eintragen. */
export const setCreatorOwnerIx = (program: BattleProgram, authority: PublicKey, tiktokUserId: bigint, owner: PublicKey, usdcMint: PublicKey) =>
  program.methods
    .setCreatorOwner(bn(tiktokUserId), owner)
    .accountsStrict({ authority, config: configPda(), usdcMint, creator: creatorPda(tiktokUserId), creatorVault: creatorVaultPda(tiktokUserId), tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId })
    .instruction();

/** Besitzer holt das Guthaben seines Creator-Kontos ab. */
export const claimCreatorIx = (program: BattleProgram, owner: PublicKey, tiktokUserId: bigint, ownerUsdc: PublicKey) =>
  program.methods
    .claimCreator(bn(tiktokUserId))
    .accountsStrict({ owner, config: configPda(), creator: creatorPda(tiktokUserId), creatorVault: creatorVaultPda(tiktokUserId), ownerUsdc, tokenProgram: TOKEN_PROGRAM_ID })
    .instruction();

/** Admin oder Keeper: verfallenes Guthaben (180 Tage ohne Gutschrift) an die Treasury. */
export const sweepCreatorIx = (program: BattleProgram, authority: PublicKey, tiktokUserId: bigint, treasuryUsdc: PublicKey) =>
  program.methods
    .sweepCreator(bn(tiktokUserId))
    .accountsStrict({ authority, config: configPda(), creator: creatorPda(tiktokUserId), creatorVault: creatorVaultPda(tiktokUserId), treasuryUsdc, tokenProgram: TOKEN_PROGRAM_ID })
    .instruction();

export interface ConfigUpdate {
  feeBaseBps?: number;
  feeRampBps?: number;
  protocolFeeShareBps?: number;
  creatorFeeShareBps?: number;
  paused?: boolean;
}

/** Admin: Gebührenparameter ändern (nur die angegebenen Felder). */
export const updateConfigIx = (program: BattleProgram, admin: PublicKey, u: ConfigUpdate) =>
  program.methods
    .updateConfig(null, null, u.paused ?? null, u.feeBaseBps ?? null, u.feeRampBps ?? null, null, u.protocolFeeShareBps ?? null, u.creatorFeeShareBps ?? null)
    .accountsStrict({ admin, config: configPda() })
    .instruction();

/** Treasury = ATA der Config-PDA (nie eine Nutzer-Wallet). */
export const treasuryAtaOf = (usdcMint: PublicKey) => getAssociatedTokenAddressSync(usdcMint, configPda(), true);

/** Markt-Konto schließen (PLAN §14.7), Pfand an den Keeper. */
export const closeMarketIx = (program: BattleProgram, keeper: PublicKey, battleId: bigint) =>
  program.methods.closeMarket().accountsStrict({ keeper, config: configPda(), market: marketPda(battleId) }).instruction();
