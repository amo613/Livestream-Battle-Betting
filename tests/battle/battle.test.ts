// End-to-End-Tests des battle-Programms in LiteSVM. Ein Zustand, sequenzielle Schritte wie im
// echten Leben: Bootstrap → LP → Markt → Trades (Owner + Session-Key) → Ticks → Pausen → Auflösung →
// Claims → Void → LP-Withdraw. Nach jedem Schritt die Solvenz-Invarianten. Erwartete Zahlen sind
// handgerechnet (Kommentare) oder gegen die getestete TS-Referenz (packages/domain) geprüft,
// die mit denselben Handrechnungen abgesichert ist.
import { createApproveInstruction, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { Keypair, PublicKey, SystemProgram } from '@solana/web3.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { applyTick, exposureOf, feeBps, priceABps, quoteBuy, quoteSell } from '../../packages/domain/src/pricing/cpmm.ts';
import { signTick, signedTickIx, type SignedTickFields } from '../../packages/domain/src/program/signed-tick.ts';
import { MarketMirror } from '../../apps/engine/src/market/mirror.ts';
import type { BattleTick } from '../../packages/domain/src/types.ts';
import { accFeeIncrement, pendingFees, sharesForDeposit } from '../../packages/domain/src/vault/math.ts';
import {
  CONFIG_PARAMS,
  MARKET_STATUS,
  SIDE,
  VAULT_PARAMS,
  WINNER,
  buyIx,
  buyWithTickIx,
  claimCreatorIx,
  claimIx,
  closeMarketIx,
  claimLpFeesIx,
  collateralVaultPda,
  configPda,
  createSessionIx,
  creatorPda,
  creatorVaultPda,
  creditCreatorsIx,
  depositLpIx,
  feeVaultPda,
  liquidityVaultPda,
  lpPositionPda,
  lpVaultPda,
  marketPda,
  openMarketIx,
  positionPda,
  postTickIx,
  resolveIx,
  sellIx,
  sellWithTickIx,
  sessionPda,
  setCreatorOwnerIx,
  setHaltIx,
  sweepCreatorIx,
  updateConfigIx,
  voidMarketIx,
  withdrawLpIx,
} from '../../packages/domain/src/program/client.ts';
import { Harness, big, bn } from './harness.ts';

type N = { toString(): string };
interface VaultAcc {
  ownedLiquidityUsd: N;
  openExposureUsd: N;
  totalLockedUsd: N;
  totalShares: N;
  feePoolUsd: N;
  accFeePerShare: N;
  cumHousePnl: N;
}
interface CreatorAcc {
  tiktokUserId: N;
  owner: PublicKey;
  accrued: N;
  claimed: N;
  swept: N;
  lastAccrualTs: N;
}
interface MarketAcc {
  creatorFeesA: N;
  creatorFeesB: N;
  creatorsCredited: boolean;
  status: number;
  winner: number;
  halted: boolean;
  l0: N;
  l: N;
  rA: N;
  rB: N;
  pModelBps: number;
  pPoolBps: number;
  tickId: N;
  tauS: number;
  sharesOutA: N;
  sharesOutB: N;
  collateralIn: N;
  costBasisTotal: N;
  eMax: N;
  housePaid: N;
  housePnl: N;
  scoreA: N;
  scoreB: N;
}
interface PositionAcc {
  owner: PublicKey;
  sharesA: N;
  sharesB: N;
  costBasisA: N;
  costBasisB: N;
  rentPayer: PublicKey;
}
interface LpPositionAcc {
  shares: N;
  unlockTs: N;
  feesClaimedUsd: N;
}
type User = { keypair: Keypair; usdc: PublicKey };
type Session = { key: Keypair; pda: PublicKey };

const USD = 1_000_000n;
const BATTLE = 42n;
const BATTLE_VOID = 43n;
const BATTLE_BOTH = 44n;
const BATTLE_EXPO = 45n;
const BATTLE_CLOCK = 46n;
const BATTLE_TICK = 47n;
const BATTLE_CREATOR = 48n;
const BATTLE_CREATOR_VOID = 49n;
const BATTLE_CREATOR_EMPTY = 50n;
/** Bootstrap mit den Parametern vor dem Creator-Split (Handrechnungen der älteren Blöcke); der Creator-Block schaltet per update_config um. */
const LEGACY_CONFIG = { protocolFeeShareBps: 2_000, feeBaseBps: 100, feeRampBps: 300, eMaxBps: 4_000 };
const L0 = 1_000n * USD;
const DURATION = 301;
const FEE_BASE = 100n;
const FEE_RAMP = 300n;

let h: Harness;
let treasury: PublicKey;
let lp1: User;
let lp2: User;
let t1: User;
let t2: User;
let t3: User;
let t4: User;
let session: Session;

const vaultAcc = () => h.account<VaultAcc>('lpVault', lpVaultPda());
const marketAcc = (id = BATTLE) => h.account<MarketAcc>('market', marketPda(id));
const posOf = (u: User, id = BATTLE) => h.account<PositionAcc>('position', positionPda(marketPda(id), u.keypair.publicKey));
const reservesOf = (m: MarketAcc) => ({ rA: big(m.rA), rB: big(m.rB) });
const bookOf = (m: MarketAcc) => ({ sharesOutA: big(m.sharesOutA), sharesOutB: big(m.sharesOutB), collateralIn: big(m.collateralIn), housePaid: big(m.housePaid), costBasisTotal: big(m.costBasisTotal) });

const tradeAccounts = (u: User, s: Session | null = null) => ({
  authority: s ? s.key.publicKey : u.keypair.publicKey,
  owner: u.keypair.publicKey,
  session: s ? s.pda : null,
  ownerUsdc: u.usdc,
  treasuryUsdc: treasury,
});

// Alle Helfer liefern Thunks: bauen ist async, senden ist sync — so fängt expectError den Fehler.
const buy = async (u: User, side: 1 | 2, gross: bigint, tick: bigint, minOut = 0n, id = BATTLE, s: Session | null = null) => {
  const ix = await buyIx(h.program, id, tradeAccounts(u, s), side, gross, minOut, tick);
  return () => h.send([ix], [s ? s.key : u.keypair]);
};
const sell = async (u: User, side: 1 | 2, shares: bigint, tick: bigint, minOut = 0n, id = BATTLE) => {
  const ix = await sellIx(h.program, id, tradeAccounts(u), side, shares, minOut, tick);
  return () => h.send([ix], [u.keypair]);
};
const tick = async (id: bigint, t: { scoreA: bigint; scoreB: bigint; tauS: number; pModelBps: number; tickId: bigint }) => {
  const ix = await postTickIx(h.program, h.payer.publicKey, id, t);
  return () => h.send([ix], [h.payer]);
};
const claim = async (u: User, id = BATTLE, rentPayer = u.keypair.publicKey) => {
  const ix = await claimIx(h.program, id, h.payer.publicKey, u.keypair.publicKey, u.usdc, rentPayer);
  return () => h.send([ix], [h.payer]);
};
/** Signierter Tick (PLAN.md §13): Keeper = h.payer (keeper_authority), issuedTs = LiteSVM-Uhr. */
const signed = (id: bigint, t: { tickId: bigint; tauS: number; scoreA: bigint; scoreB: bigint; pModelBps: number; issuedTs?: number }, signer = h.payer) =>
  signTick({ battleId: id, tickId: t.tickId, issuedTs: t.issuedTs ?? h.now(), tauS: t.tauS, scoreA: t.scoreA, scoreB: t.scoreB, pModelBps: t.pModelBps }, signer.secretKey);
type Signed = ReturnType<typeof signed>;
/** [Ed25519-Instruction, buy_with_tick]; `claim` erlaubt einen anderen Tick im Argument als in der Signatur (Manipulationstests). */
const buyWithTick = async (u: User, side: 1 | 2, gross: bigint, st: Signed, minOut = 0n, id = BATTLE_TICK, opts: { claim?: SignedTickFields; withoutSigIx?: boolean; sigPubkey?: Uint8Array; s?: Session | null } = {}) => {
  const ix = await buyWithTickIx(h.program, id, tradeAccounts(u, opts.s ?? null), side, gross, minOut, opts.claim ?? st.tick);
  const ixs = opts.withoutSigIx ? [ix] : [signedTickIx(opts.sigPubkey ? { ...st, signer: opts.sigPubkey } : st), ix];
  return () => h.send(ixs, [opts.s ? opts.s.key : u.keypair]);
};
const sellWithTick = async (u: User, side: 1 | 2, shares: bigint, st: Signed, minOut = 0n, id = BATTLE_TICK) => {
  const ix = await sellWithTickIx(h.program, id, tradeAccounts(u), side, shares, minOut, st.tick);
  return () => h.send([signedTickIx(st), ix], [u.keypair]);
};
const openMarket = async (battleId: bigint, l0 = L0, tauS = 301, keeper = h.payer) => {
  // Start = jetzt (LiteSVM-Uhr): die Uhr-Sperre in require_tradable rechnet mit start_ms + duration_s
  const ix = await openMarketIx(h.program, keeper.publicKey, { battleId, creatorA: battleId * 10n + 1n, creatorB: battleId * 10n + 2n, p0Bps: 5_000, l0, durationS: DURATION, startMs: h.now() * 1000, tauS });
  return () => h.send([ix], [keeper]);
};

/** Solvenz-Invarianten (PLAN.md §1c). */
const checkInvariants = (label: string) => {
  const v = vaultAcc();
  const markets = h.accountsOf<MarketAcc>('market');
  // I1: physisches Collateral == Σ collateral_in + noch nicht gutgeschriebene Creator-Anteile (PLAN §14)
  const collateralSum = markets.reduce((s, m) => s + big(m.collateralIn) + (m.creatorsCredited ? 0n : big(m.creatorFeesA) + big(m.creatorFeesB)), 0n);
  expect(h.tokenBalance(collateralVaultPda()), `${label}: collateral_vault`).toBe(collateralSum);
  // I9: Σ Creator-Konten == Σ (accrued − claimed − swept)
  const creators = h.accountsOf<CreatorAcc>('creator');
  const creatorBalances = creators.reduce((s, c) => s + h.tokenBalance(creatorVaultPda(big(c.tiktokUserId))), 0n);
  expect(creatorBalances, `${label}: creator vaults`).toBe(creators.reduce((s, c) => s + big(c.accrued) - big(c.claimed) - big(c.swept), 0n));
  // I2: LP-Kapital physisch == Buchwert owned
  expect(h.tokenBalance(liquidityVaultPda()), `${label}: liquidity_vault`).toBe(big(v.ownedLiquidityUsd));
  // I3: Fee-Topf physisch == fee_pool
  expect(h.tokenBalance(feeVaultPda()), `${label}: fee_vault`).toBe(big(v.feePoolUsd));
  // I4: total_locked == Σ e_max offener Märkte
  const open = (m: MarketAcc) => m.status === MARKET_STATUS.OPEN || m.status === MARKET_STATUS.SUSPENDED;
  expect(big(v.totalLockedUsd), `${label}: total_locked`).toBe(markets.filter(open).reduce((s, m) => s + big(m.eMax), 0n));
  for (const m of markets) {
    if (!open(m)) continue;
    // I5: Exposure je offenem Markt ≤ e_max
    const ci = big(m.collateralIn);
    const liab = (x: bigint) => (x > ci ? x - ci : 0n);
    const worst = [liab(big(m.sharesOutA)), liab(big(m.sharesOutB)), liab(big(m.costBasisTotal))].reduce((a, b) => (a > b ? a : b));
    expect(big(m.housePaid) + worst <= big(m.eMax), `${label}: exposure`).toBe(true);
    // I6: rA·rB ≥ l² (Pool nie benachteiligt)
    expect(big(m.rA) * big(m.rB) >= big(m.l) * big(m.l), `${label}: k ≥ l²`).toBe(true);
  }
  // I8: open_exposure == Σ exposure() offener Märkte (NAV-Abzug)
  const openExposure = markets.filter(open).reduce((s, m) => s + exposureOf(bookOf(m)), 0n);
  expect(big(v.openExposureUsd), `${label}: open_exposure`).toBe(openExposure);
  // I7: Positionen summieren auf die Markt-Bücher
  const positions = h.accountsOf<PositionAcc & { market: PublicKey }>('position');
  const byMarket = new Map<string, { a: bigint; b: bigint; cost: bigint }>();
  for (const p of positions) {
    const k = p.market.toBase58();
    const cur = byMarket.get(k) ?? { a: 0n, b: 0n, cost: 0n };
    byMarket.set(k, { a: cur.a + big(p.sharesA), b: cur.b + big(p.sharesB), cost: cur.cost + big(p.costBasisA) + big(p.costBasisB) });
  }
  for (const id of [BATTLE, BATTLE_VOID, BATTLE_BOTH, BATTLE_EXPO, BATTLE_CLOCK, BATTLE_TICK]) {
    const pk = marketPda(id).toBase58();
    if (!h.exists(marketPda(id))) continue;
    const m = marketAcc(id);
    const sums = byMarket.get(pk) ?? { a: 0n, b: 0n, cost: 0n };
    expect(sums.a, `${label}: Σ shares_a ${id}`).toBe(big(m.sharesOutA));
    expect(sums.b, `${label}: Σ shares_b ${id}`).toBe(big(m.sharesOutB));
    expect(sums.cost, `${label}: Σ cost_basis ${id}`).toBe(big(m.costBasisTotal));
  }
};

beforeAll(async () => {
  h = new Harness();
  treasury = h.tokenAccount(configPda(), 0n);
  lp1 = h.user(10_000);
  lp2 = h.user(5_000);
  t1 = h.user(1_000);
  t2 = h.user(1_000);
  t3 = h.user(5_000);
  t4 = h.user(1_000);
  const key = Keypair.generate();
  h.airdrop(key.publicKey, 1);
  session = { key, pda: sessionPda(t4.keypair.publicKey, key.publicKey) };

  h.send(
    [
      await h.program.methods
        .initConfig(LEGACY_CONFIG.protocolFeeShareBps, LEGACY_CONFIG.feeBaseBps, LEGACY_CONFIG.feeRampBps, LEGACY_CONFIG.eMaxBps)
        .accountsStrict({ admin: h.payer.publicKey, config: configPda(), usdcMint: h.usdcMint.publicKey, treasuryUsdc: treasury, systemProgram: SystemProgram.programId })
        .instruction(),
    ],
    [h.payer],
  );
  h.send(
    [
      await h.program.methods
        .initLpVault({
          lockSeconds: VAULT_PARAMS.lockSeconds,
          maxUtilizationOpenBps: VAULT_PARAMS.maxUtilizationOpenBps,
          maxUtilizationWithdrawBps: VAULT_PARAMS.maxUtilizationWithdrawBps,
          minDepositUsd: bn(VAULT_PARAMS.minDepositUsd),
        })
        .accountsStrict({
          admin: h.payer.publicKey,
          config: configPda(),
          lpVault: lpVaultPda(),
          usdcMint: h.usdcMint.publicKey,
          liquidityVault: liquidityVaultPda(),
          collateralVault: collateralVaultPda(),
          feeVault: feeVaultPda(),
          tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .instruction(),
    ],
    [h.payer],
  );
});

describe('LP-Vault', () => {
  it('erster Deposit 1:1, zweiter zum NAV, Erst-Deposit-Minimum greift', async () => {
    const small = await depositLpIx(h.program, lp1.keypair.publicKey, lp1.usdc, 50n * USD, 0n);
    h.expectError('DepositTooSmall', () => h.send([small], [lp1.keypair]));
    h.send([await depositLpIx(h.program, lp1.keypair.publicKey, lp1.usdc, 10_000n * USD, 0n)], [lp1.keypair]);
    let v = vaultAcc();
    expect(big(v.ownedLiquidityUsd)).toBe(10_000n * USD);
    expect(big(v.totalShares)).toBe(10_000n * USD);
    // NAV 1,0 ⇒ 5.000 tUSDC = 5.000 Anteile
    h.send([await depositLpIx(h.program, lp2.keypair.publicKey, lp2.usdc, 5_000n * USD, 5_000n * USD)], [lp2.keypair]);
    v = vaultAcc();
    expect(big(v.totalShares)).toBe(15_000n * USD);
    expect(big(h.account<LpPositionAcc>('lpPosition', lpPositionPda(lp2.keypair.publicKey)).shares)).toBe(5_000n * USD);
    checkInvariants('nach LP-Deposits');
  });
});

describe('Markt öffnen', () => {
  it('reserviert e_max = 40 % von L0 und setzt symmetrische Reserven bei p0 = 50 %', async () => {
    (await openMarket(BATTLE))();
    const m = marketAcc();
    expect(m.status).toBe(MARKET_STATUS.OPEN);
    expect(big(m.eMax)).toBe(400n * USD);
    expect(big(m.l)).toBe(L0);
    expect([big(m.rA), big(m.rB)]).toEqual([L0, L0]);
    expect(m.pPoolBps).toBe(5_000);
    expect(big(vaultAcc().totalLockedUsd)).toBe(400n * USD);
    checkInvariants('nach open_market');
  });
  it('Vault-Auslastung: e_max über 70 % des LP-Kapitals wird abgelehnt', async () => {
    // owned 15.000 · 0,7 = 10.500 frei; l0 = 30.000 ⇒ e_max 12.000 ⇒ 400 + 12.000 > 10.500
    h.expectError('VaultUtilizationFull', await openMarket(999n, 30_000n * USD));
  });
  it('nur der Keeper darf öffnen', async () => {
    h.expectError('NotAuthorized', await openMarket(998n, L0, 301, t1.keypair));
  });
});

describe('Handel gegen Tick 0', () => {
  it('Kauf A 100 tUSDC: Gebühr 1 %, 189,081892 Anteile, Preis 5470 bps, Gebühr 20/80 gesplittet', async () => {
    const logs = (await buy(t1, SIDE.A, 100n * USD, 0n))();
    const m = marketAcc();
    // Handrechnung (siehe cpmm.test.ts): net 99e6, rB' = 1.099e9, rA' = ⌈1e18/1.099e9⌉ = 909_918_108,
    // out = 1e9 + 99e6 − 909_918_108 = 189_081_892; Preis = ⌊1.099e13 / 2_008_918_108⌋ = 5470
    expect(big(m.sharesOutA)).toBe(189_081_892n);
    expect(big(m.collateralIn)).toBe(99n * USD);
    expect(big(m.costBasisTotal)).toBe(99n * USD);
    expect([big(m.rA), big(m.rB)]).toEqual([909_918_108n, 1_099_000_000n]);
    expect(m.pPoolBps).toBe(5_470);
    expect(h.tokenBalance(t1.usdc)).toBe(900n * USD);
    // Gebühr 1e6: 20 % = 200.000 Treasury, 80 % = 800.000 fee_vault; acc = 8e5·1e12/1,5e10 = 53_333_333
    expect(h.tokenBalance(treasury)).toBe(200_000n);
    const v = vaultAcc();
    expect(big(v.feePoolUsd)).toBe(800_000n);
    expect(big(v.accFeePerShare)).toBe(accFeeIncrement(800_000n, 15_000n * USD));
    expect(big(v.accFeePerShare)).toBe(53_333_333n);
    const p = posOf(t1);
    expect(big(p.sharesA)).toBe(189_081_892n);
    expect(big(p.costBasisA)).toBe(99n * USD);
    expect(big(p.costBasisB)).toBe(0n);
    const cu = Harness.cuFromLogs(logs);
    console.log(`buy CU: ${cu}`);
    expect(cu).toBeGreaterThan(0);
    expect(cu).toBeLessThan(80_000);
    checkInvariants('nach erstem Kauf');
  });
  it('veralteter Tick, zu großer Trade, ungültige Seite, Mindestanteile', async () => {
    h.expectError('StaleTick', await buy(t1, SIDE.A, 10n * USD, 1n));
    h.expectError('TradeTooLarge', await buy(t2, SIDE.B, 200n * USD, 0n)); // net 198 > 10 % von 1.000
    h.expectError('SharesBelowMinimum', await buy(t2, SIDE.B, 10n * USD, 0n, 100n * USD));
    const badSide = await buyIx(h.program, BATTLE, tradeAccounts(t2), 3 as 1, 10n * USD, 0n, 0n);
    h.expectError('InvalidSide', () => h.send([badSide], [t2.keypair]));
  });
});

describe('Ticks', () => {
  it('erster Tick: Reserven exakt wie die TS-Referenz, keine Sprung-Pause', async () => {
    const before = marketAcc();
    const logs = (await tick(BATTLE, { scoreA: 8_000n, scoreB: 4_000n, tauS: 240, pModelBps: 8_000, tickId: 1n }))();
    console.log(`post_tick CU: ${Harness.cuFromLogs(logs)}`);
    const m = marketAcc();
    const ref = applyTick(L0, 240, DURATION, 8_000n, reservesOf(before));
    // w(240) = 5000 + 5000·61/301 = 6013; p_target = (6013·8000 + 3987·5470)/1e4 = 6991
    expect(ref.pTarget).toBe(6_991n);
    expect(big(m.l)).toBe(ref.l);
    expect([big(m.rA), big(m.rB)]).toEqual([ref.reserves.rA, ref.reserves.rB]);
    expect(m.pPoolBps).toBe(Number(priceABps(ref.reserves)));
    expect(m.status).toBe(MARKET_STATUS.OPEN);
    expect(big(m.tickId)).toBe(1n);
    expect(m.tauS).toBe(240);
    checkInvariants('nach Tick 1');
  });
  it('Tick-ID muss steigen; Modellpreis im Rahmen; nur der Keeper', async () => {
    h.expectError('TickNotNewer', await tick(BATTLE, { scoreA: 8_000n, scoreB: 4_000n, tauS: 239, pModelBps: 8_000, tickId: 1n }));
    h.expectError('InvalidParam', await tick(BATTLE, { scoreA: 8_000n, scoreB: 4_000n, tauS: 239, pModelBps: 9_950, tickId: 2n }));
    const foreign = await postTickIx(h.program, t1.keypair.publicKey, BATTLE, { scoreA: 1n, scoreB: 1n, tauS: 200, pModelBps: 5_000, tickId: 2n });
    h.expectError('NotAuthorized', () => h.send([foreign], [t1.keypair]));
  });
});

describe('Handel gegen Tick 1 (Gebührenrampe, Verkauf, Session-Key)', () => {
  it('Kauf B 50 tUSDC mit 112 bps Gebühr entspricht quoteBuy', async () => {
    const before = marketAcc();
    const fee = feeBps(240, DURATION, FEE_BASE, FEE_RAMP);
    expect(fee).toBe(112n); // 100 + 300·61²/301² = 100 + 12,32
    const q = quoteBuy(reservesOf(before), bookOf(before), 'B', 50n * USD, fee, big(before.l), big(before.eMax));
    expect(q.ok).toBe(true);
    expect(q.fee).toBe(560_000n);
    (await buy(t2, SIDE.B, 50n * USD, 1n, q.out))();
    const m = marketAcc();
    expect(big(m.sharesOutB)).toBe(q.out);
    expect([big(m.rA), big(m.rB)]).toEqual([q.reserves.rA, q.reserves.rB]);
    expect(big(m.collateralIn)).toBe(q.book.collateralIn);
    expect(h.tokenBalance(t2.usdc)).toBe(950n * USD);
    checkInvariants('nach Kauf B');
  });
  it('Verkauf der Hälfte von T1s A-Anteilen entspricht quoteSell; Kostenbasis halbiert', async () => {
    const before = marketAcc();
    const p = posOf(t1);
    const half = big(p.sharesA) / 2n;
    const q = quoteSell(reservesOf(before), bookOf(before), 'A', half, feeBps(240, DURATION, FEE_BASE, FEE_RAMP));
    const usdcBefore = h.tokenBalance(t1.usdc);
    h.expectError('PayoutBelowMinimum', await sell(t1, SIDE.A, half, 1n, q.payout + 1n));
    h.expectError('InsufficientShares', await sell(t1, SIDE.A, big(p.sharesA) + 1n, 1n));
    const logs = (await sell(t1, SIDE.A, half, 1n, q.payout))();
    console.log(`sell CU: ${Harness.cuFromLogs(logs)}`);
    const m = marketAcc();
    expect(h.tokenBalance(t1.usdc) - usdcBefore).toBe(q.payout);
    expect(big(m.sharesOutA)).toBe(q.book.sharesOutA);
    expect(big(m.collateralIn)).toBe(q.book.collateralIn);
    expect([big(m.rA), big(m.rB)]).toEqual([q.reserves.rA, q.reserves.rB]);
    const after = posOf(t1);
    expect(big(after.sharesA)).toBe(big(p.sharesA) - half);
    // cost_removed = ⌊99e6 · half / shares⌋
    expect(big(after.costBasisA)).toBe(99n * USD - (99n * USD * half) / big(p.sharesA));
    expect(big(m.housePaid)).toBe(0n); // Erlös lag unter dem Collateral, kein Zugriff aufs LP-Kapital
    checkInvariants('nach Verkauf');
  });
  it('Session-Key: einmal signieren, dann handelt der Browser-Key; Spend-Cap und Ablauf greifen', async () => {
    // kurze Session: der Ablauf muss VOR dem Uhr-Schluss des Battles (293 s nach Start) liegen
    const expires = h.now() + 100;
    h.send(
      [
        await createSessionIx(h.program, t4.keypair.publicKey, session.key.publicKey, expires, 150n * USD),
        createApproveInstruction(t4.usdc, session.pda, t4.keypair.publicKey, 150n * USD),
      ],
      [t4.keypair],
    );
    // L(240) ≈ 893 ⇒ max. 89,3 netto je Trade; 80 brutto = 79,1 netto
    const logs = (await buy(t4, SIDE.A, 80n * USD, 1n, 0n, BATTLE, session))();
    console.log(`buy via session CU: ${Harness.cuFromLogs(logs)}`);
    expect(h.tokenBalance(t4.usdc)).toBe(920n * USD);
    expect(posOf(t4).owner.equals(t4.keypair.publicKey)).toBe(true);
    // 80 + 80 > 150 Spend-Cap
    h.expectError('SessionSpendExceeded', await buy(t4, SIDE.A, 80n * USD, 1n, 0n, BATTLE, session));
    // fremder Owner mit diesem Session-Key: PDA-Seeds passen nicht
    const wrong = await buyIx(h.program, BATTLE, { ...tradeAccounts(t3), authority: session.key.publicKey, session: session.pda }, SIDE.A, 10n * USD, 0n, 1n);
    expect(() => h.send([wrong], [session.key])).toThrow();
    // Ablauf
    h.warp(101);
    h.expectError('SessionExpired', await buy(t4, SIDE.A, 10n * USD, 1n, 0n, BATTLE, session));
    h.warp(-101);
    // ohne Session muss der Owner selbst signieren
    const foreign = await buyIx(h.program, BATTLE, { ...tradeAccounts(t3), authority: t1.keypair.publicKey }, SIDE.A, 10n * USD, 0n, 1n);
    h.expectError('NotAuthorized', () => h.send([foreign], [t1.keypair]));
    // Verkauf per Session zahlt an den Owner aus
    const p = posOf(t4);
    const usdcBefore = h.tokenBalance(t4.usdc);
    const ix = await sellIx(h.program, BATTLE, tradeAccounts(t4, session), SIDE.A, big(p.sharesA) / 2n, 0n, 1n);
    h.send([ix], [session.key]);
    expect(h.tokenBalance(t4.usdc) > usdcBefore).toBe(true);
    checkInvariants('nach Session-Trades');
  });
  it('Exposure-Cap: wiederholte Käufe auf A laufen in ExposureCapExceeded, vorher stets ≤ e_max', async () => {
    let hit = false;
    for (let i = 0; i < 40 && !hit; i++) {
      const m = marketAcc();
      const maxNet = (big(m.l) * 1_000n) / 10_000n;
      const gross = (maxNet * 10_000n) / (10_000n - 112n) - 10_000n; // knapp unter dem 10 %-Limit nach Gebühr
      try {
        (await buy(t3, SIDE.A, gross, 1n))();
        checkInvariants(`Exposure-Schleife ${i}`);
      } catch (err) {
        expect(String(err)).toContain('ExposureCapExceeded');
        hit = true;
      }
    }
    expect(hit).toBe(true);
    // liability-reduzierend (Verkauf) geht trotzdem
    const p = posOf(t3);
    (await sell(t3, SIDE.A, big(p.sharesA) / 4n, 1n))();
    checkInvariants('nach Verkauf im Cap');
  });
});

describe('Pausen', () => {
  it('τ < 8 s ⇒ Suspended, kein Handel; Score-Sprung pausiert NICHT mehr; normaler Tick ⇒ Open', async () => {
    (await tick(BATTLE, { scoreA: 9_000n, scoreB: 4_500n, tauS: 7, pModelBps: 9_500, tickId: 2n }))();
    expect(marketAcc().status).toBe(MARKET_STATUS.SUSPENDED);
    h.expectError('MarketNotOpen', await buy(t2, SIDE.A, 10n * USD, 2n));
    // Sprung: lead 4.500 → 12.000 bei total 18.000 (Δ 7.500 > 25 %): seit 06.09.2026 bleibt der Markt offen
    (await tick(BATTLE, { scoreA: 15_000n, scoreB: 3_000n, tauS: 60, pModelBps: 9_800, tickId: 3n }))();
    expect(marketAcc().status).toBe(MARKET_STATUS.OPEN);
    (await tick(BATTLE, { scoreA: 15_100n, scoreB: 3_050n, tauS: 58, pModelBps: 9_800, tickId: 4n }))();
    expect(marketAcc().status).toBe(MARKET_STATUS.OPEN);
    // in den letzten 15 s zählt nur das Modell: Pool-Preis == Modell (±1)
    (await tick(BATTLE, { scoreA: 15_200n, scoreB: 3_100n, tauS: 12, pModelBps: 9_700, tickId: 5n }))();
    expect(Math.abs(marketAcc().pPoolBps - 9_700)).toBeLessThanOrEqual(1);
    checkInvariants('nach Pausen');
  });
  it('set_halt stoppt den Handel unabhängig vom Tick', async () => {
    (await tick(BATTLE, { scoreA: 15_200n, scoreB: 3_100n, tauS: 30, pModelBps: 9_700, tickId: 6n }))();
    h.send([await setHaltIx(h.program, h.payer.publicKey, BATTLE, true)], [h.payer]);
    h.expectError('MarketHalted', await buy(t2, SIDE.A, 10n * USD, 6n));
    const foreign = await setHaltIx(h.program, t1.keypair.publicKey, BATTLE, false);
    h.expectError('NotAuthorized', () => h.send([foreign], [t1.keypair]));
    h.send([await setHaltIx(h.program, h.payer.publicKey, BATTLE, false)], [h.payer]);
  });
});

describe('Auflösung und Claims', () => {
  it('Gewinner A: Gewinner-Anteile zahlen 1:1, Haus zahlt die Differenz aus dem LP-Kapital', async () => {
    const before = marketAcc();
    const vBefore = vaultAcc();
    const obligation = big(before.sharesOutA);
    const ci = big(before.collateralIn);
    const badWinner = await resolveIx(h.program, h.payer.publicKey, BATTLE, 3 as 1, 1n, 1n, 0);
    h.expectError('InvalidWinner', () => h.send([badWinner], [h.payer]));
    const ix = await resolveIx(h.program, h.payer.publicKey, BATTLE, WINNER.A, 15_200n, 3_100n, 1_800_000_301_000);
    const logs = h.send([ix], [h.payer]);
    console.log(`resolve CU: ${Harness.cuFromLogs(logs)}`);
    const m = marketAcc();
    const v = vaultAcc();
    expect(m.status).toBe(MARKET_STATUS.RESOLVED);
    expect(m.winner).toBe(WINNER.A);
    expect(big(m.collateralIn)).toBe(obligation);
    // Haus-Ergebnis = collateral_in − obligation (negativ = Verlust)
    const delta = ci - obligation;
    expect(big(v.ownedLiquidityUsd) - big(vBefore.ownedLiquidityUsd)).toBe(delta);
    expect(big(m.housePnl) - big(before.housePnl)).toBe(delta);
    expect(big(v.totalLockedUsd)).toBe(0n);
    expect(-big(m.housePnl) <= big(m.eMax)).toBe(true); // Verlust nie über e_max
    h.expectError('MarketFinalized', await tick(BATTLE, { scoreA: 1n, scoreB: 1n, tauS: 1, pModelBps: 5_000, tickId: 7n }));
    h.expectError('MarketNotOpen', await buy(t2, SIDE.A, 10n * USD, 6n));
    const again = await resolveIx(h.program, h.payer.publicKey, BATTLE, WINNER.B, 1n, 2n, 0);
    h.expectError('MarketFinalized', () => h.send([again], [h.payer]));
    checkInvariants('nach resolve');
  });
  it('Claims: A-Halter bekommen Anteile 1:1, B-Halter 0, Positionen werden geschlossen, Vault geht auf 0', async () => {
    for (const u of [t1, t2, t3, t4]) {
      const p = posOf(u);
      // T4 hat per Session-Key gekauft: der hat die Rent gezahlt und bekommt sie zurück, nicht der Owner
      const payer = u === t4 ? session.key.publicKey : u.keypair.publicKey;
      expect(p.rentPayer.equals(payer)).toBe(true);
      const usdcBefore = h.tokenBalance(u.usdc);
      const solBefore = h.svm.getBalance(payer.toBase58() as never) as unknown as bigint;
      const ownerSolBefore = h.svm.getBalance(u.keypair.publicKey.toBase58() as never) as unknown as bigint;
      h.expectError('NotAuthorized', await claim(u, BATTLE, h.payer.publicKey)); // Rent geht nur an den echten Zahler
      (await claim(u, BATTLE, payer))();
      expect(h.tokenBalance(u.usdc) - usdcBefore).toBe(big(p.sharesA));
      expect(h.exists(positionPda(marketPda(BATTLE), u.keypair.publicKey))).toBe(false);
      const solAfter = h.svm.getBalance(payer.toBase58() as never) as unknown as bigint;
      expect(solAfter > solBefore).toBe(true); // Rent zurück an den Zahler, obwohl der Keeper gecrankt hat
      if (u === t4) expect(h.svm.getBalance(u.keypair.publicKey.toBase58() as never) as unknown as bigint).toBe(ownerSolBefore);
    }
    const m = marketAcc();
    expect(big(m.collateralIn)).toBe(0n);
    expect(big(m.sharesOutA)).toBe(0n);
    expect(big(m.sharesOutB)).toBe(0n);
    checkInvariants('nach Claims');
  });
});

describe('Void', () => {
  it('Void erstattet die Kostenbasis; ein Verkauf über dem Collateral zieht vorher LP-Kapital', async () => {
    (await openMarket(BATTLE_VOID))();
    (await buy(t1, SIDE.A, 100n * USD, 0n, 0n, BATTLE_VOID))();
    (await buy(t2, SIDE.B, 40n * USD, 0n, 0n, BATTLE_VOID))();
    // Tick auf 95 % für A: T1s Anteile sind jetzt mehr wert als das Collateral des Markts
    (await tick(BATTLE_VOID, { scoreA: 50_000n, scoreB: 1_000n, tauS: 20, pModelBps: 9_500, tickId: 1n }))();
    const mBefore = marketAcc(BATTLE_VOID);
    const vBefore = vaultAcc();
    const p1 = posOf(t1, BATTLE_VOID);
    const q = quoteSell(reservesOf(mBefore), bookOf(mBefore), 'A', big(p1.sharesA), feeBps(20, DURATION, FEE_BASE, FEE_RAMP));
    expect(q.gross > big(mBefore.collateralIn)).toBe(true);
    (await sell(t1, SIDE.A, big(p1.sharesA), 1n, 0n, BATTLE_VOID))();
    const mAfter = marketAcc(BATTLE_VOID);
    const draw = q.gross - big(mBefore.collateralIn);
    expect(big(mAfter.housePaid)).toBe(draw);
    expect(big(mAfter.collateralIn)).toBe(0n);
    expect(big(vBefore.ownedLiquidityUsd) - big(vaultAcc().ownedLiquidityUsd)).toBe(draw);
    checkInvariants('nach Verkauf über Collateral');
    // Void: T2 bekommt seine Kostenbasis (40 − 1 % = 39,6) zurück, das Haus zahlt sie
    const t2Before = h.tokenBalance(t2.usdc);
    h.send([await voidMarketIx(h.program, h.payer.publicKey, BATTLE_VOID, 1)], [h.payer]);
    const mv = marketAcc(BATTLE_VOID);
    expect(mv.status).toBe(MARKET_STATUS.VOID);
    expect(big(mv.collateralIn)).toBe(big(mv.costBasisTotal));
    expect(big(mv.costBasisTotal)).toBe(39_600_000n);
    (await claim(t2, BATTLE_VOID))();
    expect(h.tokenBalance(t2.usdc) - t2Before).toBe(39_600_000n);
    (await claim(t1, BATTLE_VOID))(); // T1 hat alles verkauft: Kostenbasis 0, Position wird nur geschlossen
    expect(big(marketAcc(BATTLE_VOID).collateralIn)).toBe(0n);
    checkInvariants('nach Void-Claims');
  });
});

describe('LP-Gebühren und Withdraw', () => {
  it('LP1 holt Gebühren ab (2/3 des LP-Topfs), Withdraw erst nach der Sperre mit 10 bps', async () => {
    const v = vaultAcc();
    const lpPos = h.account<LpPositionAcc>('lpPosition', lpPositionPda(lp1.keypair.publicKey));
    const pending = pendingFees(big(lpPos.shares), big(v.accFeePerShare), 0n);
    expect(pending > 0n).toBe(true);
    const before = h.tokenBalance(lp1.usdc);
    h.send([await claimLpFeesIx(h.program, lp1.keypair.publicKey, lp1.usdc)], [lp1.keypair]);
    expect(h.tokenBalance(lp1.usdc) - before).toBe(pending);
    const again = await claimLpFeesIx(h.program, lp1.keypair.publicKey, lp1.usdc);
    h.expectError('NothingToClaim', () => h.send([again], [lp1.keypair]));
    // Sperre 300 s ab Deposit; Uhr steht noch auf START_TS
    const early = await withdrawLpIx(h.program, lp1.keypair.publicKey, lp1.usdc, 1_000n * USD, 0n);
    h.expectError('LpLocked', () => h.send([early], [lp1.keypair]));
    h.warp(301);
    const v2 = vaultAcc();
    const gross = (1_000n * USD * big(v2.ownedLiquidityUsd)) / big(v2.totalShares);
    const fee = (gross * 10n + 9_999n) / 10_000n;
    const b = h.tokenBalance(lp1.usdc);
    h.send([await withdrawLpIx(h.program, lp1.keypair.publicKey, lp1.usdc, 1_000n * USD, gross - fee)], [lp1.keypair]);
    expect(h.tokenBalance(lp1.usdc) - b).toBe(gross - fee);
    expect(big(vaultAcc().totalShares)).toBe(big(v2.totalShares) - 1_000n * USD);
    // Haus-Ergebnis über beide Märkte ist im Vault sichtbar
    console.log(`cum_house_pnl: ${big(vaultAcc().cumHousePnl)}`);
    checkInvariants('nach LP-Withdraw');
  });
});

describe('Beide Seiten gehalten (Kostenbasis je Seite)', () => {
  // Befund 04.09.2026: mit EINER Kostenbasis pro Position zog der Verkauf aller A-Anteile
  // cost_basis · shares_a / shares_a = alles ab, obwohl B noch gehalten wurde. Void hätte 0 erstattet.
  it('Verkauf aller A-Anteile lässt die B-Kostenbasis stehen; Void erstattet genau sie', async () => {
    (await openMarket(BATTLE_BOTH))();
    // Tick 0, τ = 301 ⇒ Gebühr 1 %: 50 → 49,5 netto auf A, 100 → 99 netto auf B
    (await buy(t3, SIDE.A, 50n * USD, 0n, 0n, BATTLE_BOTH))();
    (await buy(t3, SIDE.B, 100n * USD, 0n, 0n, BATTLE_BOTH))();
    let p = posOf(t3, BATTLE_BOTH);
    expect(big(p.costBasisA)).toBe(49_500_000n);
    expect(big(p.costBasisB)).toBe(99_000_000n);
    expect(big(marketAcc(BATTLE_BOTH).costBasisTotal)).toBe(148_500_000n);
    checkInvariants('beide Seiten gekauft');

    (await sell(t3, SIDE.A, big(p.sharesA), 0n, 0n, BATTLE_BOTH))();
    p = posOf(t3, BATTLE_BOTH);
    expect(big(p.sharesA)).toBe(0n);
    expect(big(p.costBasisA)).toBe(0n);
    expect(big(p.costBasisB)).toBe(99_000_000n);
    expect(big(marketAcc(BATTLE_BOTH).costBasisTotal)).toBe(99_000_000n);
    checkInvariants('A verkauft, B gehalten');

    const before = h.tokenBalance(t3.usdc);
    h.send([await voidMarketIx(h.program, h.payer.publicKey, BATTLE_BOTH, 1)], [h.payer]);
    (await claim(t3, BATTLE_BOTH))();
    expect(h.tokenBalance(t3.usdc) - before).toBe(99_000_000n);
    expect(h.exists(positionPda(marketPda(BATTLE_BOTH), t3.keypair.publicKey))).toBe(false);
    expect(big(marketAcc(BATTLE_BOTH).collateralIn)).toBe(0n);
    checkInvariants('Void-Refund beider Seiten');
  });
});

describe('Exposure-Guard beim Verkauf, Oracle-Konsistenz, Uhr-Sperre, NAV mit Exposure (Review 05.09.2026)', () => {
  it('Verkauf, der die Haftung der anderen Seite über e_max hebt, wird abgelehnt; kleinere Verkäufe gehen', async () => {
    (await openMarket(BATTLE_EXPO))();
    // 10× je 100 auf A und B: Exposure bleibt klein (beide Seiten gedeckt), alle Käufe passieren
    for (let i = 0; i < 10; i++) {
      (await buy(t3, SIDE.A, 100n * USD, 0n, 0n, BATTLE_EXPO))();
      (await buy(t3, SIDE.B, 100n * USD, 0n, 0n, BATTLE_EXPO))();
    }
    checkInvariants('20 Käufe beide Seiten');
    // Tick auf 86 % für A: A-Anteile sind jetzt teuer, ein Ausverkauf zieht das Collateral unter die B-Haftung
    (await tick(BATTLE_EXPO, { scoreA: 5_000n, scoreB: 500n, tauS: 100, pModelBps: 8_600, tickId: 1n }))();
    const m = marketAcc(BATTLE_EXPO);
    const p = posOf(t3, BATTLE_EXPO);
    const fee = feeBps(100, DURATION, FEE_BASE, FEE_RAMP);
    const all = quoteSell(reservesOf(m), bookOf(m), 'A', big(p.sharesA), fee, big(m.eMax));
    expect(all.ok).toBe(false); // TS-Referenz sagt dasselbe wie das Programm
    h.expectError('ExposureCapExceeded', await sell(t3, SIDE.A, big(p.sharesA), 1n, 0n, BATTLE_EXPO));
    // Ein Verkauf, der die Exposure unter e_max hält: 1/10 der Anteile
    const part = big(p.sharesA) / 10n;
    const q = quoteSell(reservesOf(m), bookOf(m), 'A', part, fee, big(m.eMax));
    expect(q.ok).toBe(true);
    (await sell(t3, SIDE.A, part, 1n, q.payout, BATTLE_EXPO))();
    expect(exposureOf(bookOf(marketAcc(BATTLE_EXPO))) <= big(m.eMax)).toBe(true);
    checkInvariants('nach Teilverkauf unter e_max');
  });
  it('NAV zieht die offene Exposure ab: eine Einzahlung bekommt entsprechend mehr Anteile', async () => {
    const v = vaultAcc();
    expect(big(v.openExposureUsd) > 0n).toBe(true);
    const book = { ownedLiquidity: big(v.ownedLiquidityUsd), totalLocked: big(v.totalLockedUsd), totalShares: big(v.totalShares), feePool: big(v.feePoolUsd), accFeePerShare: big(v.accFeePerShare), openExposure: big(v.openExposureUsd) };
    const expected = sharesForDeposit(book, 100n * USD);
    const naive = (100n * USD * big(v.totalShares)) / big(v.ownedLiquidityUsd);
    expect(expected > naive).toBe(true);
    const lp3 = h.user(1_000); // frischer LP, damit die Anteile exakt der Vorschau entsprechen
    h.send([await depositLpIx(h.program, lp3.keypair.publicKey, lp3.usdc, 100n * USD, expected)], [lp3.keypair]);
    const after = h.account<LpPositionAcc>('lpPosition', lpPositionPda(lp3.keypair.publicKey));
    expect(big(after.shares)).toBe(expected);
    checkInvariants('nach Deposit mit offener Exposure');
  });
  it('resolve lehnt Gewinner ohne passenden Score und Unentschieden ab', async () => {
    const wrong = await resolveIx(h.program, h.payer.publicKey, BATTLE_EXPO, WINNER.A, 100n, 500n, 1_800_000_301_000);
    h.expectError('InvalidWinner', () => h.send([wrong], [h.payer]));
    const tie = await resolveIx(h.program, h.payer.publicKey, BATTLE_EXPO, WINNER.B, 300n, 300n, 1_800_000_301_000);
    h.expectError('InvalidWinner', () => h.send([tie], [h.payer]));
    // Void räumt den Markt auf; die Exposure verlässt den NAV-Abzug
    h.send([await voidMarketIx(h.program, h.payer.publicKey, BATTLE_EXPO, 1)], [h.payer]);
    (await claim(t3, BATTLE_EXPO))();
    checkInvariants('nach Void des Exposure-Markts');
  });
  it('die Uhr sperrt den Handel 8 s vor Battle-Ende, auch ohne Keeper-Halt', async () => {
    (await openMarket(BATTLE_CLOCK))();
    (await buy(t2, SIDE.A, 10n * USD, 0n, 0n, BATTLE_CLOCK))();
    h.warp(294); // start + 301 − 8 = 293 s nach Start ⇒ 294 ist drüber
    h.expectError('BattleOver', await buy(t2, SIDE.A, 10n * USD, 0n, 0n, BATTLE_CLOCK));
    h.expectError('BattleOver', await sell(t2, SIDE.A, 1_000_000n, 0n, 0n, BATTLE_CLOCK));
    h.warp(-294);
    (await buy(t2, SIDE.A, 10n * USD, 0n, 0n, BATTLE_CLOCK))();
    h.send([await voidMarketIx(h.program, h.payer.publicKey, BATTLE_CLOCK, 1)], [h.payer]);
    (await claim(t2, BATTLE_CLOCK))();
    checkInvariants('nach Uhr-Test');
  });
});

describe('Handel mit signiertem Tick (PLAN.md §13)', () => {
  /** Erwartung wie das Programm: Tick anwenden (falls neuer als der Markt), dann Kauf zur Gebühr des Tick-τ. */
  const expectBuy = (m: MarketAcc, t: SignedTickFields, side: 'A' | 'B', gross: bigint) => {
    const fresh = t.tickId > big(m.tickId);
    const r = fresh ? applyTick(L0, t.tauS, DURATION, BigInt(t.pModelBps), reservesOf(m)) : { reserves: reservesOf(m), l: big(m.l) };
    const tau = fresh ? t.tauS : m.tauS;
    return quoteBuy(r.reserves, bookOf(m), side, gross, feeBps(tau, DURATION, FEE_BASE, FEE_RAMP), r.l, big(m.eMax));
  };

  it('gültiger Tick: Reserven wie post_tick + buy, Markt trägt Tick-Werte, Slippage-Grenze greift', async () => {
    (await openMarket(BATTLE_TICK))();
    const st = signed(BATTLE_TICK, { tickId: 1n, tauS: 250, scoreA: 1_000n, scoreB: 500n, pModelBps: 7_000 });
    const before = marketAcc(BATTLE_TICK);
    // Referenz: L = L0·√(250/301) ≈ 911,4 tUSDC (Trade-Deckel 10 % davon ⇒ 50 statt 100), p_target = w·0,70 + (1−w)·0,50
    // mit w = 0,5 + 0,5·(1 − 250/301), dann Kauf 49,5 netto zur Gebühr aus τ = 250
    const q = expectBuy(before, st.tick, 'A', 50n * USD);
    expect(q.ok).toBe(true);
    expect(expectBuy(before, st.tick, 'A', 100n * USD).ok).toBe(false); // 99 netto > 10 % der geschrumpften Tiefe
    h.expectError('SharesBelowMinimum', await buyWithTick(t1, SIDE.A, 50n * USD, st, q.out + 1n));
    h.expectError('TradeTooLarge', await buyWithTick(t1, SIDE.A, 100n * USD, st));
    const usdcBefore = h.tokenBalance(t1.usdc);
    const logs = (await buyWithTick(t1, SIDE.A, 50n * USD, st, q.out))();
    console.log(`buy_with_tick CU: ${Harness.cuFromLogs(logs)}`);
    const m = marketAcc(BATTLE_TICK);
    expect(big(m.tickId)).toBe(1n);
    expect(m.pModelBps).toBe(7_000);
    expect(m.tauS).toBe(250);
    expect([big(m.scoreA), big(m.scoreB)]).toEqual([1_000n, 500n]);
    expect(m.status).toBe(MARKET_STATUS.OPEN);
    expect(big(m.sharesOutA)).toBe(q.out);
    expect([big(m.rA), big(m.rB)]).toEqual([q.reserves.rA, q.reserves.rB]);
    expect(big(posOf(t1, BATTLE_TICK).sharesA)).toBe(q.out);
    expect(usdcBefore - h.tokenBalance(t1.usdc)).toBe(50n * USD);
    checkInvariants('nach buy_with_tick');
  });

  it('derselbe Tick ein zweites Mal: keine zweite Re-Zentrierung, nur der Trade bewegt den Pool', async () => {
    const st = signed(BATTLE_TICK, { tickId: 1n, tauS: 250, scoreA: 1_000n, scoreB: 500n, pModelBps: 7_000 });
    const before = marketAcc(BATTLE_TICK);
    const plain = quoteBuy(reservesOf(before), bookOf(before), 'B', 50n * USD, feeBps(before.tauS, DURATION, FEE_BASE, FEE_RAMP), big(before.l), big(before.eMax));
    expect(expectBuy(before, st.tick, 'B', 50n * USD).out).toBe(plain.out);
    (await buyWithTick(t2, SIDE.B, 50n * USD, st))();
    const m = marketAcc(BATTLE_TICK);
    expect(big(m.sharesOutB)).toBe(plain.out);
    expect(big(m.tickId)).toBe(1n);
    checkInvariants('nach zweitem Trade auf Tick 1');
  });

  it('Ablehnungen: älterer Tick, fremder Signer, fehlende Ed25519-Instruction, manipuliertes Argument, anderer Markt', async () => {
    const base = { tauS: 249, scoreA: 1_100n, scoreB: 500n, pModelBps: 7_100 };
    h.expectError('StaleTick', await buyWithTick(t3, SIDE.A, 10n * USD, signed(BATTLE_TICK, { tickId: 0n, ...base })));
    // fremder Signer mit eigenem Pubkey: die Runtime-Prüfung stimmt, unser Programm lehnt ab, weil es nicht der Keeper ist
    h.expectError('InvalidTickSignature', await buyWithTick(t3, SIDE.A, 10n * USD, signed(BATTLE_TICK, { tickId: 2n, ...base }, Keypair.generate())));
    // fremde Signatur unter dem Keeper-Pubkey: fällt schon im Ed25519-Programm (Custom 2 = InvalidSignature), unser Code läuft gar nicht
    const forged = await buyWithTick(t3, SIDE.A, 10n * USD, signed(BATTLE_TICK, { tickId: 2n, ...base }, Keypair.generate()), 0n, BATTLE_TICK, { sigPubkey: h.payer.publicKey.toBytes() });
    expect(() => forged()).toThrow(/index: 1, error: InstructionErrorCustom \{ code: 2 \}/);
    h.expectError('InvalidTickSignature', await buyWithTick(t3, SIDE.A, 10n * USD, signed(BATTLE_TICK, { tickId: 2n, ...base }), 0n, BATTLE_TICK, { withoutSigIx: true }));
    const st = signed(BATTLE_TICK, { tickId: 2n, ...base });
    h.expectError('InvalidTickSignature', await buyWithTick(t3, SIDE.A, 10n * USD, st, 0n, BATTLE_TICK, { claim: { ...st.tick, pModelBps: 9_000 } })); // Argument ≠ signierte Nachricht
    h.expectError('InvalidTickSignature', await buyWithTick(t3, SIDE.A, 10n * USD, st, 0n, BATTLE_TICK, { claim: { ...st.tick, tickId: 3n } }));
    h.expectError('TickMarketMismatch', await buyWithTick(t3, SIDE.A, 10n * USD, signed(BATTLE, { tickId: 2n, ...base }), 0n, BATTLE_TICK)); // Tick für Markt 42 auf Markt 47
    expect(big(marketAcc(BATTLE_TICK).tickId)).toBe(1n); // nichts davon hat den Markt verändert
    checkInvariants('nach abgelehnten Ticks');
  });

  it('Frische: 5 s alt ist ok, 6 s alt oder 3 s in der Zukunft ist abgelaufen; die Uhr des Programms entscheidet', async () => {
    const base = { tauS: 248, scoreA: 1_200n, scoreB: 500n, pModelBps: 7_150 };
    h.expectError('TickExpired', await buyWithTick(t3, SIDE.A, 10n * USD, signed(BATTLE_TICK, { tickId: 2n, ...base, issuedTs: h.now() - 6 })));
    h.expectError('TickExpired', await buyWithTick(t3, SIDE.A, 10n * USD, signed(BATTLE_TICK, { tickId: 2n, ...base, issuedTs: h.now() + 3 })));
    const st = signed(BATTLE_TICK, { tickId: 2n, ...base, issuedTs: h.now() - 5 });
    (await buyWithTick(t3, SIDE.A, 10n * USD, st))();
    expect(big(marketAcc(BATTLE_TICK).tickId)).toBe(2n);
    // derselbe Tick nach 6 s: abgelaufen, obwohl die Signatur stimmt
    h.warp(6);
    h.expectError('TickExpired', await buyWithTick(t3, SIDE.A, 10n * USD, st));
    h.warp(-6);
    checkInvariants('nach Frische-Tests');
  });

  it('τ < 8 s im Tick pausiert den Markt: kein Handel', async () => {
    h.expectError('MarketNotOpen', await buyWithTick(t3, SIDE.A, 10n * USD, signed(BATTLE_TICK, { tickId: 3n, tauS: 7, scoreA: 1_200n, scoreB: 500n, pModelBps: 7_200 })));
    // die Prüfung lehnt vor dem Trade ab: der Markt bleibt bei Tick 2 und offen
    const m = marketAcc(BATTLE_TICK);
    expect(big(m.tickId)).toBe(2n);
    expect(m.status).toBe(MARKET_STATUS.OPEN);
  });

  it('zehn Käufer mit demselben Tick: gleicher Modellpreis, steigende Pool-Preise, Slippage-Grenze greift beim letzten', async () => {
    const st = signed(BATTLE_TICK, { tickId: 3n, tauS: 240, scoreA: 1_500n, scoreB: 600n, pModelBps: 7_400 });
    const buyers = Array.from({ length: 10 }, () => h.user(1_000));
    const firstQuote = expectBuy(marketAcc(BATTLE_TICK), st.tick, 'A', 20n * USD);
    let lastPrice = 0;
    for (const [i, u] of buyers.entries()) {
      const m = marketAcc(BATTLE_TICK);
      const q = expectBuy(m, st.tick, 'A', 20n * USD);
      if (i === 9) {
        h.expectError('SharesBelowMinimum', await buyWithTick(u, SIDE.A, 20n * USD, st, firstQuote.out)); // erwartet den Preis des ersten
      }
      (await buyWithTick(u, SIDE.A, 20n * USD, st, q.out))();
      const after = marketAcc(BATTLE_TICK);
      expect(big(after.sharesOutA) - big(m.sharesOutA)).toBe(q.out);
      expect(after.pModelBps).toBe(7_400);
      expect(after.pPoolBps).toBeGreaterThan(lastPrice);
      lastPrice = after.pPoolBps;
    }
    expect(big(marketAcc(BATTLE_TICK).tickId)).toBe(3n);
    checkInvariants('nach zehn Käufern');
  });

  it('Verkauf mit neuerem Tick: Tick wird angewendet, Auszahlung wie die Referenz, Slippage-Grenze greift', async () => {
    const st = signed(BATTLE_TICK, { tickId: 4n, tauS: 200, scoreA: 1_600n, scoreB: 900n, pModelBps: 6_800 });
    const m = marketAcc(BATTLE_TICK);
    const held = big(posOf(t1, BATTLE_TICK).sharesA);
    const r = applyTick(L0, 200, DURATION, 6_800n, reservesOf(m));
    const q = quoteSell(r.reserves, bookOf(m), 'A', held / 2n, feeBps(200, DURATION, FEE_BASE, FEE_RAMP), big(m.eMax));
    expect(q.ok).toBe(true);
    h.expectError('PayoutBelowMinimum', await sellWithTick(t1, SIDE.A, held / 2n, st, q.payout + 1n));
    const usdcBefore = h.tokenBalance(t1.usdc);
    (await sellWithTick(t1, SIDE.A, held / 2n, st, q.payout))();
    expect(h.tokenBalance(t1.usdc) - usdcBefore).toBe(q.payout);
    const after = marketAcc(BATTLE_TICK);
    expect(big(after.tickId)).toBe(4n);
    expect(after.tauS).toBe(200);
    expect(big(posOf(t1, BATTLE_TICK).sharesA)).toBe(held - held / 2n);
    checkInvariants('nach sell_with_tick');
  });

  it('gemischt: post_tick des Keepers (Tick 5) zählt, signierter Tick 5 handelt, signierter Tick 4 ist veraltet', async () => {
    (await tick(BATTLE_TICK, { scoreA: 1_700n, scoreB: 900n, tauS: 190, pModelBps: 6_900, tickId: 5n }))();
    h.expectError('StaleTick', await buyWithTick(t2, SIDE.A, 10n * USD, signed(BATTLE_TICK, { tickId: 4n, tauS: 200, scoreA: 1_600n, scoreB: 900n, pModelBps: 6_800 })));
    const st = signed(BATTLE_TICK, { tickId: 5n, tauS: 190, scoreA: 1_700n, scoreB: 900n, pModelBps: 6_900 });
    const m = marketAcc(BATTLE_TICK);
    const q = expectBuy(m, st.tick, 'A', 10n * USD);
    (await buyWithTick(t2, SIDE.A, 10n * USD, st, q.out))();
    expect(big(marketAcc(BATTLE_TICK).sharesOutA) - big(m.sharesOutA)).toBe(q.out);
    checkInvariants('nach gemischten Ticks');
  });

  it('Kreuzprobe: der Engine-Spiegel zeigt exakt den Preis, den der Trade auf der Chain bekommt', async () => {
    // Der Spiegel rechnet mit CONFIG_PARAMS (Produktion): ab hier läuft die Chain mit denselben Gebühren (update_config, PLAN §14)
    h.send([await updateConfigIx(h.program, h.payer.publicKey, { feeBaseBps: CONFIG_PARAMS.feeBaseBps, feeRampBps: CONFIG_PARAMS.feeRampBps, protocolFeeShareBps: CONFIG_PARAMS.protocolFeeShareBps, creatorFeeShareBps: CONFIG_PARAMS.creatorFeeShareBps })], [h.payer]);
    const m = marketAcc(BATTLE_TICK);
    const mirror = new MarketMirror(BATTLE_TICK.toString(), marketPda(BATTLE_TICK).toBase58(), L0, 0.5, DURATION, m.tauS, h.now() * 1000);
    mirror.syncFromChain({ rA: big(m.rA), rB: big(m.rB), l: big(m.l), tickId: big(m.tickId), ...bookOf(m), halted: m.halted });
    expect(mirror.snapshot().tickId).toBe(Number(m.tickId));
    // Oracle-Tick wie im Betrieb: Scores + Restzeit, den Modellpreis rechnet der Spiegel selbst
    const oracle: BattleTick = { battleId: BATTLE_TICK.toString(), t: h.now() * 1000, scoreA: 2_400, scoreB: 900, tauS: 150, durationS: DURATION, status: 1, source: 'selfmade-poll' };
    mirror.tick(oracle);
    const snap = mirror.snapshot();
    expect(snap.tickId).toBe(Number(m.tickId) + 1);
    const cur = mirror.signable(h.now() * 1000)!;
    const st = signed(BATTLE_TICK, { tickId: cur.tickId, tauS: cur.tauS, scoreA: cur.scoreA, scoreB: cur.scoreB, pModelBps: cur.pModelBps });
    // Vorschau aus dem Spiegel (wie quote.ts im Web) …
    const preview = quoteBuy({ rA: big(snap.rA), rB: big(snap.rB) }, bookOf(m), 'B', 30n * USD, BigInt(snap.feeBps), big(snap.l), big(snap.eMax));
    // … muss dem Chain-Ergebnis mit genau diesem signierten Tick entsprechen
    (await buyWithTick(t3, SIDE.B, 30n * USD, st, preview.out))();
    const after = marketAcc(BATTLE_TICK);
    expect(big(after.sharesOutB) - big(m.sharesOutB)).toBe(preview.out);
    expect([big(after.rA), big(after.rB)]).toEqual([preview.reserves.rA, preview.reserves.rB]);
    expect(after.pModelBps).toBe(cur.pModelBps);
    // Abgleich danach: Spiegel übernimmt den Chain-Stand, Projektion und Chain sind identisch
    mirror.syncFromChain({ rA: big(after.rA), rB: big(after.rB), l: big(after.l), tickId: big(after.tickId), ...bookOf(after), halted: after.halted });
    expect(mirror.snapshot().priceABps).toBe(after.pPoolBps);
    checkInvariants('nach Kreuzprobe');
  });

  it('Auflösung und Claim nach signierten Ticks laufen wie gehabt', async () => {
    const m = marketAcc(BATTLE_TICK);
    const ix = await resolveIx(h.program, h.payer.publicKey, BATTLE_TICK, WINNER.A, 2_400n, 900n, h.now() * 1000);
    h.send([ix], [h.payer]);
    expect(marketAcc(BATTLE_TICK).status).toBe(MARKET_STATUS.RESOLVED);
    const sharesA = big(posOf(t1, BATTLE_TICK).sharesA);
    const before = h.tokenBalance(t1.usdc);
    (await claim(t1, BATTLE_TICK))();
    expect(h.tokenBalance(t1.usdc) - before).toBe(sharesA); // 1 tUSDC je Gewinner-Anteil
    h.expectError('MarketFinalized', await buyWithTick(t2, SIDE.A, 10n * USD, signed(BATTLE_TICK, { tickId: 7n, tauS: 100, scoreA: 2_400n, scoreB: 900n, pModelBps: 8_000 })));
    void m;
    checkInvariants('nach Auflösung des Tick-Markts');
  });
});

describe('Creator-Beteiligung (PLAN.md §14)', () => {
  const CREATOR_A = BATTLE_CREATOR * 10n + 1n; // 481
  const CREATOR_B = BATTLE_CREATOR * 10n + 2n; // 482
  const creatorOf = (id: bigint) => h.account<CreatorAcc>('creator', creatorPda(id));
  const vaultOf = (id: bigint) => h.tokenBalance(creatorVaultPda(id));
  const credit = async (battleId: bigint, keeper = h.payer) => {
    const ix = await creditCreatorsIx(h.program, keeper.publicKey, battleId, battleId * 10n + 1n, battleId * 10n + 2n, h.usdcMint.publicKey);
    return () => h.send([ix], [keeper]);
  };
  const setOwner = async (id: bigint, owner: PublicKey, authority = h.payer) => {
    const ix = await setCreatorOwnerIx(h.program, authority.publicKey, id, owner, h.usdcMint.publicKey);
    return () => h.send([ix], [authority]);
  };
  const claimCreator = async (u: User, id: bigint) => {
    const ix = await claimCreatorIx(h.program, u.keypair.publicKey, id, u.usdc);
    return () => h.send([ix], [u.keypair]);
  };
  const sweep = async (id: bigint, authority = h.payer) => {
    const ix = await sweepCreatorIx(h.program, authority.publicKey, id, treasury);
    return () => h.send([ix], [authority]);
  };
  const feeAt = (tauS: number) => feeBps(tauS, DURATION, BigInt(CONFIG_PARAMS.feeBaseBps), BigInt(CONFIG_PARAMS.feeRampBps));
  const creatorShare = (fee: bigint) => (fee * BigInt(CONFIG_PARAMS.creatorFeeShareBps)) / 10_000n;

  it('update_config: 1,2 % Basis, 2 % Rampe, 25 % Creator, 16,67 % Treasury (seit der Kreuzprobe aktiv); Anteile zusammen höchstens 100 %', async () => {
    const c = h.account<{ feeBaseBps: number; feeRampBps: number; protocolFeeShareBps: number; creatorFeeShareBps: number }>('config', configPda());
    expect([c.feeBaseBps, c.feeRampBps, c.protocolFeeShareBps, c.creatorFeeShareBps]).toEqual([120, 200, 1_667, 2_500]);
    const tooMuch = await updateConfigIx(h.program, h.payer.publicKey, { protocolFeeShareBps: 8_000 }); // 8 000 + 2 500 > 10 000
    h.expectError('InvalidParam', () => h.send([tooMuch], [h.payer]));
    const foreign = await updateConfigIx(h.program, t1.keypair.publicKey, { creatorFeeShareBps: 0 });
    h.expectError('NotAuthorized', () => h.send([foreign], [t1.keypair]));
  });

  it('Dreiteilung je Trade, zugerechnet nach Seite: Kauf A 80, Kauf B 40, Verkauf A; Handrechnung', async () => {
    (await openMarket(BATTLE_CREATOR))();
    const treasuryBefore = h.tokenBalance(treasury);
    const feeBefore = big(vaultAcc().feePoolUsd);
    // Kauf A 80 tUSDC bei τ 290: fee_bps = 120 + ⌊200·(11/301)²⌋ = 120 ⇒ Gebühr ⌈80e6·120/10000⌉ = 960 000
    // Creator ⌊960 000·0,25⌋ = 240 000 · Protokoll ⌊960 000·0,1667⌋ = 160 032 · LPs Rest 559 968
    const st1 = signed(BATTLE_CREATOR, { tickId: 1n, tauS: 290, scoreA: 100n, scoreB: 100n, pModelBps: 5_000 });
    expect(feeAt(290)).toBe(120n);
    (await buyWithTick(t1, SIDE.A, 80n * USD, st1, 0n, BATTLE_CREATOR))();
    let m = marketAcc(BATTLE_CREATOR);
    expect(big(m.creatorFeesA)).toBe(240_000n);
    expect(big(m.creatorFeesB)).toBe(0n);
    expect(h.tokenBalance(treasury) - treasuryBefore).toBe(160_032n);
    expect(big(vaultAcc().feePoolUsd) - feeBefore).toBe(559_968n);
    // Kauf B 40 tUSDC mit demselben Tick: Gebühr 480 000 ⇒ Creator B 120 000
    (await buyWithTick(t2, SIDE.B, 40n * USD, st1, 0n, BATTLE_CREATOR))();
    m = marketAcc(BATTLE_CREATOR);
    expect(big(m.creatorFeesB)).toBe(120_000n);
    // Verkauf der Hälfte von A: Gebühr auf den Brutto-Erlös, Creator A bekommt ein Viertel davon
    const held = big(posOf(t1, BATTLE_CREATOR).sharesA);
    const q = quoteSell(reservesOf(m), bookOf(m), 'A', held / 2n, feeAt(m.tauS), big(m.eMax));
    (await sellWithTick(t1, SIDE.A, held / 2n, st1, 0n, BATTLE_CREATOR))();
    m = marketAcc(BATTLE_CREATOR);
    expect(big(m.creatorFeesA)).toBe(240_000n + creatorShare(q.fee));
    expect(m.creatorsCredited).toBe(false);
    checkInvariants('nach Trades mit Creator-Anteil');
  });

  it('credit_creators nach Resolve: zwei Transfers aus dem Collateral-Vault in die Creator-Konten, danach idempotent', async () => {
    const m0 = marketAcc(BATTLE_CREATOR);
    h.expectError('MarketNotFinalized', await credit(BATTLE_CREATOR)); // offener Markt
    h.send([await resolveIx(h.program, h.payer.publicKey, BATTLE_CREATOR, WINNER.A, 900n, 100n, h.now() * 1000)], [h.payer]);
    h.expectError('NotAuthorized', await credit(BATTLE_CREATOR, t3.keypair)); // nur der Keeper
    const collateralBefore = h.tokenBalance(collateralVaultPda());
    const logs = (await credit(BATTLE_CREATOR))();
    console.log(`credit_creators CU: ${Harness.cuFromLogs(logs)}`);
    expect(collateralBefore - h.tokenBalance(collateralVaultPda())).toBe(big(m0.creatorFeesA) + big(m0.creatorFeesB));
    expect(vaultOf(CREATOR_A)).toBe(big(m0.creatorFeesA));
    expect(vaultOf(CREATOR_B)).toBe(big(m0.creatorFeesB));
    const a = creatorOf(CREATOR_A);
    expect(big(a.tiktokUserId)).toBe(CREATOR_A);
    expect(big(a.accrued)).toBe(big(m0.creatorFeesA));
    expect(a.owner.equals(PublicKey.default)).toBe(true); // unverifiziert
    expect(Number(a.lastAccrualTs)).toBe(h.now());
    expect(marketAcc(BATTLE_CREATOR).creatorsCredited).toBe(true);
    h.expectError('CreatorsAlreadyCredited', await credit(BATTLE_CREATOR));
    checkInvariants('nach credit_creators');
    // Claims der Nutzer laufen wie gehabt, Creator-Konten unberührt
    (await claim(t1, BATTLE_CREATOR))();
    expect(vaultOf(CREATOR_A)).toBe(big(m0.creatorFeesA));
    checkInvariants('nach Claim im Creator-Markt');
  });

  it('Void: Creator-Anteile werden genauso gutgeschrieben, die Nutzer bekommen exakt ihre Kostenbasis zurück', async () => {
    (await openMarket(BATTLE_CREATOR_VOID))();
    const st = signed(BATTLE_CREATOR_VOID, { tickId: 1n, tauS: 280, scoreA: 300n, scoreB: 100n, pModelBps: 6_000 });
    (await buyWithTick(t3, SIDE.A, 60n * USD, st, 0n, BATTLE_CREATOR_VOID))();
    (await buyWithTick(t4, SIDE.B, 30n * USD, st, 0n, BATTLE_CREATOR_VOID))();
    const m = marketAcc(BATTLE_CREATOR_VOID);
    // Gebühr 60e6·120/10000 = 720 000 ⇒ Creator 180 000; 30e6 ⇒ 360 000 ⇒ 90 000
    expect([big(m.creatorFeesA), big(m.creatorFeesB)]).toEqual([180_000n, 90_000n]);
    h.send([await voidMarketIx(h.program, h.payer.publicKey, BATTLE_CREATOR_VOID, 5)], [h.payer]);
    (await credit(BATTLE_CREATOR_VOID))();
    const idA = BATTLE_CREATOR_VOID * 10n + 1n;
    const idB = BATTLE_CREATOR_VOID * 10n + 2n;
    expect([vaultOf(idA), vaultOf(idB)]).toEqual([180_000n, 90_000n]);
    // Refund = Kostenbasis (netto nach Gebühr): 60 − 0,72 und 30 − 0,36
    const before3 = h.tokenBalance(t3.usdc);
    (await claim(t3, BATTLE_CREATOR_VOID))();
    expect(h.tokenBalance(t3.usdc) - before3).toBe(59_280_000n);
    const before4 = h.tokenBalance(t4.usdc);
    (await claim(t4, BATTLE_CREATOR_VOID))();
    expect(h.tokenBalance(t4.usdc) - before4).toBe(29_640_000n);
    checkInvariants('nach Void mit Creator-Gutschrift');
  });

  it('Markt ohne Trades: Gutschrift 0 setzt nur das Flag', async () => {
    (await openMarket(BATTLE_CREATOR_EMPTY))();
    h.send([await resolveIx(h.program, h.payer.publicKey, BATTLE_CREATOR_EMPTY, WINNER.B, 10n, 20n, h.now() * 1000)], [h.payer]);
    (await credit(BATTLE_CREATOR_EMPTY))();
    expect(marketAcc(BATTLE_CREATOR_EMPTY).creatorsCredited).toBe(true);
    expect(vaultOf(BATTLE_CREATOR_EMPTY * 10n + 1n)).toBe(0n);
    // 0 ist keine Gutschrift: die Verfall-Frist startet nicht (last_accrual_ts bleibt 0)
    expect(Number(creatorOf(BATTLE_CREATOR_EMPTY * 10n + 1n).lastAccrualTs)).toBe(0);
    checkInvariants('nach leerem Markt');
  });

  it('set_creator_owner: Keeper setzt den ersten Besitzer, überschreiben darf nur der Admin, Fremde nie', async () => {
    const keeper2 = Keypair.generate();
    h.airdrop(keeper2.publicKey, 1);
    h.send([await h.program.methods.updateConfig(keeper2.publicKey, null, null, null, null, null, null, null).accountsStrict({ admin: h.payer.publicKey, config: configPda() }).instruction()], [h.payer]);
    h.expectError('NotAuthorized', await setOwner(CREATOR_A, t1.keypair.publicKey, t2.keypair)); // Fremder
    (await setOwner(CREATOR_A, t1.keypair.publicKey, keeper2))();
    expect(creatorOf(CREATOR_A).owner.equals(t1.keypair.publicKey)).toBe(true);
    h.expectError('NotAuthorized', await setOwner(CREATOR_A, t2.keypair.publicKey, keeper2)); // Keeper darf nicht überschreiben
    (await setOwner(CREATOR_A, t1.keypair.publicKey, keeper2))(); // derselbe Besitzer nochmal ist erlaubt
    (await setOwner(CREATOR_A, t2.keypair.publicKey))(); // Admin (payer) darf
    (await setOwner(CREATOR_A, t1.keypair.publicKey))(); // zurück
    // Verifikation vor dem ersten Markt legt Konto und Token-Konto an
    const fresh = 777n;
    (await setOwner(fresh, t4.keypair.publicKey, keeper2))();
    expect(big(creatorOf(fresh).tiktokUserId)).toBe(fresh);
    expect(vaultOf(fresh)).toBe(0n);
    h.send([await h.program.methods.updateConfig(h.payer.publicKey, null, null, null, null, null, null, null).accountsStrict({ admin: h.payer.publicKey, config: configPda() }).instruction()], [h.payer]);
    checkInvariants('nach set_creator_owner');
  });

  it('claim_creator: nur der Besitzer, unverifiziert geht nicht, zweiter Claim hat nichts', async () => {
    const amount = vaultOf(CREATOR_A);
    expect(amount).toBeGreaterThan(0n);
    h.expectError('NotAuthorized', await claimCreator(t2, CREATOR_A)); // falscher Besitzer
    h.expectError('CreatorNotVerified', await claimCreator(t2, CREATOR_B)); // kein Besitzer gesetzt
    const before = h.tokenBalance(t1.usdc);
    const logs = (await claimCreator(t1, CREATOR_A))();
    console.log(`claim_creator CU: ${Harness.cuFromLogs(logs)}`);
    expect(h.tokenBalance(t1.usdc) - before).toBe(amount);
    expect(vaultOf(CREATOR_A)).toBe(0n);
    expect(big(creatorOf(CREATOR_A).claimed)).toBe(amount);
    h.expectError('NothingToClaim', await claimCreator(t1, CREATOR_A));
    checkInvariants('nach claim_creator');
  });

  it('sweep_creator: erst 180 Tage nach der letzten Gutschrift, auch bei gesetztem Besitzer; Rest geht an die Treasury', async () => {
    const amountB = vaultOf(CREATOR_B);
    expect(amountB).toBeGreaterThan(0n);
    h.expectError('CreatorNotExpired', await sweep(CREATOR_B));
    h.warp(179 * 86_400);
    h.expectError('CreatorNotExpired', await sweep(CREATOR_B));
    h.warp(86_400);
    h.expectError('NotAuthorized', await sweep(CREATOR_B, t2.keypair));
    const treasuryBefore = h.tokenBalance(treasury);
    (await sweep(CREATOR_B))();
    expect(h.tokenBalance(treasury) - treasuryBefore).toBe(amountB);
    expect(big(creatorOf(CREATOR_B).swept)).toBe(amountB);
    expect(vaultOf(CREATOR_B)).toBe(0n);
    h.expectError('NothingToClaim', await sweep(CREATOR_B));
    // verifizierter Creator (Void-Markt A, Besitzer t3) verfällt genauso
    const idA = BATTLE_CREATOR_VOID * 10n + 1n;
    (await setOwner(idA, t3.keypair.publicKey))();
    (await sweep(idA))();
    expect(vaultOf(idA)).toBe(0n);
    checkInvariants('nach sweep_creator');
  });
});

describe('Markt-Konten schließen (PLAN.md §14.7)', () => {
  const closeMarket = async (id: bigint, keeper = h.payer) => {
    const ix = await closeMarketIx(h.program, keeper.publicKey, id);
    return () => h.send([ix], [keeper]);
  };
  const lamports = (pk: PublicKey) => h.svm.getBalance(pk.toBase58() as never) as bigint;

  it('offener Markt, nicht abgeholte Position und fehlende Creator-Gutschrift blockieren das Schließen; nur der Keeper', async () => {
    const id = 60n;
    (await openMarket(id))();
    h.expectError('MarketNotClosable', await closeMarket(id)); // offen
    const st = signed(id, { tickId: 1n, tauS: 280, scoreA: 100n, scoreB: 50n, pModelBps: 6_000 });
    (await buyWithTick(t2, SIDE.A, 30n * USD, st, 0n, id))();
    h.send([await resolveIx(h.program, h.payer.publicKey, id, WINNER.A, 900n, 100n, h.now() * 1000)], [h.payer]);
    h.expectError('MarketNotClosable', await closeMarket(id)); // Position offen, Anteile nicht gutgeschrieben
    (await claim(t2, id))();
    h.expectError('MarketNotClosable', await closeMarket(id)); // Anteile noch nicht gutgeschrieben
    const ix = await creditCreatorsIx(h.program, h.payer.publicKey, id, id * 10n + 1n, id * 10n + 2n, h.usdcMint.publicKey);
    h.send([ix], [h.payer]);
    h.expectError('NotAuthorized', await closeMarket(id, t1.keypair));
    const rent = lamports(marketPda(id));
    const before = lamports(h.payer.publicKey);
    (await closeMarket(id))();
    expect(h.exists(marketPda(id))).toBe(false);
    // Pfand exakt zurück (abzüglich der Tx-Gebühr des Keepers)
    expect(lamports(h.payer.publicKey) - before + 5_000n).toBe(rent);
    expect(rent).toBeGreaterThan(2_000_000n); // Rent-Minimum für 273 Byte plus Konto-Overhead (LiteSVM: 2 790 960 Lamports)
    checkInvariants('nach close_market');
  });

  it('Markt ohne Trades direkt nach Resolve, Void-Markt nach Refunds; geschlossen bleibt geschlossen', async () => {
    const empty = 61n;
    (await openMarket(empty))();
    h.send([await resolveIx(h.program, h.payer.publicKey, empty, WINNER.B, 1n, 2n, h.now() * 1000)], [h.payer]);
    (await closeMarket(empty))(); // keine Positionen, keine Anteile ⇒ ohne credit_creators schließbar
    expect(h.exists(marketPda(empty))).toBe(false);
    const voided = 62n;
    (await openMarket(voided))();
    const st = signed(voided, { tickId: 1n, tauS: 270, scoreA: 10n, scoreB: 10n, pModelBps: 5_000 });
    (await buyWithTick(t3, SIDE.B, 25n * USD, st, 0n, voided))();
    h.send([await voidMarketIx(h.program, h.payer.publicKey, voided, 5)], [h.payer]);
    h.expectError('MarketNotClosable', await closeMarket(voided));
    (await claim(t3, voided))();
    h.send([await creditCreatorsIx(h.program, h.payer.publicKey, voided, voided * 10n + 1n, voided * 10n + 2n, h.usdcMint.publicKey)], [h.payer]);
    (await closeMarket(voided))();
    expect(h.exists(marketPda(voided))).toBe(false);
    // zweites Schließen: das Konto gibt es nicht mehr, Anchor lehnt beim Laden ab
    h.expectError('AccountNotInitialized', await closeMarket(voided));
    checkInvariants('nach Schließen von leerem und Void-Markt');
  });

  it('open_market lehnt ein laut Uhr beendetes Battle ab (geschlossene Adresse wird nicht wiederbelebt)', async () => {
    const ix = await openMarketIx(h.program, h.payer.publicKey, { battleId: 61n, creatorA: 611n, creatorB: 612n, p0Bps: 5_000, l0: L0, durationS: DURATION, startMs: (h.now() - DURATION - 5) * 1000, tauS: 0 });
    h.expectError('BattleOver', () => h.send([ix], [h.payer]));
    expect(h.exists(marketPda(61n))).toBe(false);
  });
});
