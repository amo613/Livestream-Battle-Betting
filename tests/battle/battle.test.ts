// End-to-End-Tests des battle-Programms in LiteSVM. Ein Zustand, sequenzielle Schritte wie im
// echten Leben: Bootstrap → LP → Markt → Trades (Owner + Session-Key) → Ticks → Pausen → Auflösung →
// Claims → Void → LP-Withdraw. Nach jedem Schritt die Solvenz-Invarianten. Erwartete Zahlen sind
// handgerechnet (Kommentare) oder gegen die getestete TS-Referenz (packages/domain) geprüft,
// die mit denselben Handrechnungen abgesichert ist.
import { createApproveInstruction, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { Keypair, PublicKey, SystemProgram } from '@solana/web3.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { applyTick, exposureOf, feeBps, priceABps, quoteBuy, quoteSell } from '../../packages/domain/src/pricing/cpmm.ts';
import { accFeeIncrement, pendingFees, sharesForDeposit } from '../../packages/domain/src/vault/math.ts';
import {
  CONFIG_PARAMS,
  MARKET_STATUS,
  SIDE,
  VAULT_PARAMS,
  WINNER,
  buyIx,
  claimIx,
  claimLpFeesIx,
  collateralVaultPda,
  configPda,
  createSessionIx,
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
  sessionPda,
  setHaltIx,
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
interface MarketAcc {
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
const openMarket = async (battleId: bigint, l0 = L0, tauS = 301, keeper = h.payer) => {
  // Start = jetzt (LiteSVM-Uhr): die Uhr-Sperre in require_tradable rechnet mit start_ms + duration_s
  const ix = await openMarketIx(h.program, keeper.publicKey, { battleId, creatorA: battleId * 10n + 1n, creatorB: battleId * 10n + 2n, p0Bps: 5_000, l0, durationS: DURATION, startMs: h.now() * 1000, tauS });
  return () => h.send([ix], [keeper]);
};

/** Solvenz-Invarianten (PLAN.md §1c). */
const checkInvariants = (label: string) => {
  const v = vaultAcc();
  const markets = h.accountsOf<MarketAcc>('market');
  const collateralSum = markets.reduce((s, m) => s + big(m.collateralIn), 0n);
  // I1: physisches Collateral == Σ collateral_in aller Märkte
  expect(h.tokenBalance(collateralVaultPda()), `${label}: collateral_vault`).toBe(collateralSum);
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
  for (const id of [BATTLE, BATTLE_VOID, BATTLE_BOTH, BATTLE_EXPO, BATTLE_CLOCK]) {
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
        .initConfig(CONFIG_PARAMS.protocolFeeShareBps, CONFIG_PARAMS.feeBaseBps, CONFIG_PARAMS.feeRampBps, CONFIG_PARAMS.eMaxBps)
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
