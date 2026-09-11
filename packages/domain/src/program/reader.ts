// Lesen von On-Chain-Zuständen: Markt, Positionen (je Owner, je Markt), Session, Vault, LP-Position.
import { PublicKey, type Connection } from '@solana/web3.js';
import { BATTLE_IDL, BATTLE_PROGRAM_ID, big, configPda, lpPositionPda, lpVaultPda, marketPda, positionPda, sessionPda, type BattleProgram, creatorPda, creatorVaultPda } from './client.ts';

const disc = (name: string): Buffer => {
  const entry = BATTLE_IDL.accounts.find((a) => a.name.toLowerCase() === name.toLowerCase());
  if (!entry) throw new Error(`unbekannter Account ${name}`);
  return Buffer.from(entry.discriminator);
};

export interface MarketView {
  pubkey: string;
  battleId: bigint;
  creatorA: bigint;
  creatorB: bigint;
  status: number;
  winner: number;
  halted: boolean;
  l0: bigint;
  l: bigint;
  rA: bigint;
  rB: bigint;
  pModelBps: number;
  pPoolBps: number;
  tickId: bigint;
  tauS: number;
  durationS: number;
  startMs: number;
  endMs: number;
  sharesOutA: bigint;
  sharesOutB: bigint;
  collateralIn: bigint;
  costBasisTotal: bigint;
  eMax: bigint;
  housePaid: bigint;
  housePnl: bigint;
  scoreA: bigint;
  scoreB: bigint;
  voidReason: number;
  /** Unix-Sekunden der Auflösung bzw. des Voids, 0 solange offen */
  finalizedTs: number;
  /** Creator-Anteile je Seite (PLAN §14), liegen bis credit_creators im collateral_vault */
  creatorFeesA: bigint;
  creatorFeesB: bigint;
  creatorsCredited: boolean;
}

const toMarketView = (pubkey: PublicKey, m: any): MarketView => ({
  pubkey: pubkey.toBase58(),
  battleId: big(m.battleId),
  creatorA: big(m.creatorA),
  creatorB: big(m.creatorB),
  status: m.status,
  winner: m.winner,
  halted: m.halted,
  l0: big(m.l0),
  l: big(m.l),
  rA: big(m.rA),
  rB: big(m.rB),
  pModelBps: m.pModelBps,
  pPoolBps: m.pPoolBps,
  tickId: big(m.tickId),
  tauS: m.tauS,
  durationS: m.durationS,
  startMs: Number(m.startMs),
  endMs: Number(m.endMs),
  sharesOutA: big(m.sharesOutA),
  sharesOutB: big(m.sharesOutB),
  collateralIn: big(m.collateralIn),
  costBasisTotal: big(m.costBasisTotal),
  eMax: big(m.eMax),
  housePaid: big(m.housePaid),
  housePnl: big(m.housePnl),
  scoreA: big(m.scoreA),
  scoreB: big(m.scoreB),
  voidReason: m.voidReason,
  finalizedTs: Number(m.finalizedTs ?? 0),
  creatorFeesA: big(m.creatorFeesA ?? 0),
  creatorFeesB: big(m.creatorFeesB ?? 0),
  creatorsCredited: Boolean(m.creatorsCredited),
});

export const fetchMarket = async (program: BattleProgram, battleId: bigint): Promise<MarketView | null> => {
  const pk = marketPda(battleId);
  const m = await program.account.market.fetchNullable(pk);
  return m ? toMarketView(pk, m) : null;
};

/** Mehrere Märkte in einem RPC-Aufruf (Spiegel-Abgleich der Engine); fehlende Konten werden ausgelassen. */
export const fetchMarketsByIds = (connection: Connection, program: BattleProgram, battleIds: bigint[]): Promise<MarketView[]> =>
  fetchMarketsByPubkeys(connection, program, battleIds.map(marketPda));

export const fetchMarketsByPubkeys = async (connection: Connection, program: BattleProgram, pdas: PublicKey[]): Promise<MarketView[]> => {
  if (!pdas.length) return [];
  // ponytail: ein Aufruf reicht bis 100 Konten (RPC-Limit); der Vault-Deckel liegt bei 35 Märkten.
  const infos = await connection.getMultipleAccountsInfo(pdas);
  const out: MarketView[] = [];
  infos.forEach((info, i) => {
    if (info) out.push(toMarketView(pdas[i]!, program.coder.accounts.decode('market', info.data)));
  });
  return out;
};

/** Alle on-chain offenen/pausierten Märkte (Status 0/1). */
/** Byte-Offset von Market.status: 8 Discriminator + battle_id, creator_a, creator_b (je u64). Markt-Konten werden nie
 *  geschlossen; ohne Filter käme jeder je geöffnete Markt zurück (Befund 06.09.2026: 720 × alle Konten am Tag). */
export const MARKET_STATUS_OFFSET = 8 + 8 + 8 + 8;

/** Märkte nach Status per memcmp (Status 0/1 offen, 2/3 abgeschlossen); nie ohne Filter, es gibt zehntausende Konten. */
export const fetchMarketsByStatus = async (connection: Connection, program: BattleProgram, statuses: number[]): Promise<MarketView[]> => {
  const byStatus = (status: number) =>
    connection.getProgramAccounts(BATTLE_PROGRAM_ID, {
      filters: [
        { memcmp: { offset: 0, bytes: disc('market').toString('base64'), encoding: 'base64' as const } },
        { memcmp: { offset: MARKET_STATUS_OFFSET, bytes: Buffer.from([status]).toString('base64'), encoding: 'base64' as const } },
      ],
    });
  const all = (await Promise.all(statuses.map(byStatus))).flat();
  return all.map((a) => toMarketView(a.pubkey, program.coder.accounts.decode('market', a.account.data)));
};

export const fetchOpenMarkets = async (connection: Connection, program: BattleProgram): Promise<MarketView[]> => {
  const byStatus = (status: number) =>
    connection.getProgramAccounts(BATTLE_PROGRAM_ID, {
      filters: [
        { memcmp: { offset: 0, bytes: disc('market').toString('base64'), encoding: 'base64' as const } },
        { memcmp: { offset: MARKET_STATUS_OFFSET, bytes: Buffer.from([status]).toString('base64'), encoding: 'base64' as const } },
      ],
    });
  const [open, suspended] = await Promise.all([byStatus(0), byStatus(1)]);
  return [...open, ...suspended].map((a) => toMarketView(a.pubkey, program.coder.accounts.decode('market', a.account.data)));
};

export interface PositionView {
  pubkey: string;
  owner: string;
  market: string;
  sharesA: bigint;
  sharesB: bigint;
  /** Netto eingezahlt je Seite (abzüglich anteilig verkaufter Kosten); Void-Refund = Summe. */
  costBasisA: bigint;
  costBasisB: bigint;
  /** Wer die Rent gezahlt hat (Owner oder Session-Key); Claim schließt die Position dorthin. */
  rentPayer: string;
}

const toPositionView = (pubkey: PublicKey, p: any): PositionView => ({
  pubkey: pubkey.toBase58(),
  owner: p.owner.toBase58(),
  market: p.market.toBase58(),
  sharesA: big(p.sharesA),
  sharesB: big(p.sharesB),
  costBasisA: big(p.costBasisA),
  costBasisB: big(p.costBasisB),
  rentPayer: p.rentPayer.toBase58(),
});

/** Eine Position per PDA (ein Konto-Read); null, wenn nie gehandelt oder nach Claim geschlossen. */
export const fetchPosition = async (program: BattleProgram, market: PublicKey, owner: PublicKey): Promise<PositionView | null> => {
  const pk = positionPda(market, owner);
  const p = await program.account.position.fetchNullable(pk);
  return p ? toPositionView(pk, p) : null;
};

/** Alle Positionen eines Owners (memcmp auf owner, Offset 8) oder eines Markts (Offset 40). */
export const fetchPositions = async (connection: Connection, program: BattleProgram, filter: { owner?: PublicKey; market?: PublicKey }): Promise<PositionView[]> => {
  const filters = [{ memcmp: { offset: 0, bytes: disc('position').toString('base64'), encoding: 'base64' as const } }];
  if (filter.owner) filters.push({ memcmp: { offset: 8, bytes: filter.owner.toBase58(), encoding: 'base58' as never } } as never);
  if (filter.market) filters.push({ memcmp: { offset: 40, bytes: filter.market.toBase58(), encoding: 'base58' as never } } as never);
  const accounts = await connection.getProgramAccounts(BATTLE_PROGRAM_ID, { filters });
  return accounts.map((a) => toPositionView(a.pubkey, program.coder.accounts.decode('position', a.account.data)));
};

export interface SessionView {
  owner: string;
  sessionKey: string;
  expiresTs: number;
  maxSpendUsd: bigint;
  spentUsd: bigint;
}

export const fetchSession = async (program: BattleProgram, owner: PublicKey, sessionKey: PublicKey): Promise<SessionView | null> => {
  const s = await program.account.session.fetchNullable(sessionPda(owner, sessionKey));
  return s ? { owner: s.owner.toBase58(), sessionKey: s.sessionKey.toBase58(), expiresTs: Number(s.expiresTs), maxSpendUsd: big(s.maxSpendUsd), spentUsd: big(s.spentUsd) } : null;
};

export interface VaultView {
  ownedLiquidity: bigint;
  totalLocked: bigint;
  totalShares: bigint;
  feePool: bigint;
  accFeePerShare: bigint;
  lockSeconds: number;
  maxUtilizationOpenBps: number;
  maxUtilizationWithdrawBps: number;
  minDepositUsd: bigint;
  cumFees: bigint;
  cumHousePnl: bigint;
  /** Σ Exposure offener Märkte; NAV = ownedLiquidity − openExposure */
  openExposure: bigint;
}

export const fetchVault = async (program: BattleProgram): Promise<VaultView | null> => {
  const v = await program.account.lpVault.fetchNullable(lpVaultPda());
  return v
    ? {
        ownedLiquidity: big(v.ownedLiquidityUsd),
        totalLocked: big(v.totalLockedUsd),
        totalShares: big(v.totalShares),
        feePool: big(v.feePoolUsd),
        accFeePerShare: big(v.accFeePerShare),
        lockSeconds: v.lockSeconds,
        maxUtilizationOpenBps: v.maxUtilizationOpenBps,
        maxUtilizationWithdrawBps: v.maxUtilizationWithdrawBps,
        minDepositUsd: big(v.minDepositUsd),
        cumFees: big(v.cumFeesUsd),
        cumHousePnl: big(v.cumHousePnl),
        openExposure: big(v.openExposureUsd),
      }
    : null;
};

export interface LpPositionView {
  shares: bigint;
  principal: bigint;
  feeCheckpoint: bigint;
  feesClaimed: bigint;
  unlockTs: number;
}

export const fetchLpPosition = async (program: BattleProgram, owner: PublicKey): Promise<LpPositionView | null> => {
  const p = await program.account.lpPosition.fetchNullable(lpPositionPda(owner));
  return p ? { shares: big(p.shares), principal: big(p.principalUsd), feeCheckpoint: big(p.feeCheckpoint), feesClaimed: big(p.feesClaimedUsd), unlockTs: Number(p.unlockTs) } : null;
};

export const fetchConfig = async (program: BattleProgram) => {
  const c = await program.account.config.fetchNullable(configPda());
  return c
    ? {
        admin: c.admin.toBase58(),
        keeperAuthority: c.keeperAuthority.toBase58(),
        usdcMint: c.usdcMint.toBase58(),
        treasuryUsdc: c.treasuryUsdc.toBase58(),
        protocolFeeShareBps: c.protocolFeeShareBps,
        creatorFeeShareBps: c.creatorFeeShareBps,
        feeBaseBps: c.feeBaseBps,
        feeRampBps: c.feeRampBps,
        eMaxBps: c.eMaxBps,
        paused: c.paused,
      }
    : null;
};

// ---- Creator-Beteiligung (PLAN §14) ---------------------------------------------------------

export interface CreatorView {
  tiktokUserId: bigint;
  /** null = unverifiziert */
  owner: string | null;
  accrued: bigint;
  claimed: bigint;
  swept: bigint;
  /** Unix-Sekunden der letzten Gutschrift; 0 = nie */
  lastAccrualTs: number;
  /** Kontostand des Token-Kontos (abholbar) */
  available: bigint;
}

/** null, wenn der Creator noch kein Konto hat (nie in einem abgerechneten Markt, nie verifiziert). */
export const fetchCreator = async (connection: Connection, program: BattleProgram, tiktokUserId: bigint): Promise<CreatorView | null> => {
  const c = await program.account.creator.fetchNullable(creatorPda(tiktokUserId));
  if (!c) return null;
  const vault = await connection.getTokenAccountBalance(creatorVaultPda(tiktokUserId), 'confirmed').catch(() => null);
  const owner = (c.owner as PublicKey).toBase58();
  return {
    tiktokUserId: big(c.tiktokUserId),
    owner: owner === PublicKey.default.toBase58() ? null : owner,
    accrued: big(c.accrued),
    claimed: big(c.claimed),
    swept: big(c.swept),
    lastAccrualTs: Number(c.lastAccrualTs),
    available: BigInt(vault?.value.amount ?? '0'),
  };
};

/** Alle Creator-Accounts (nur Creator mit Trades oder Verifikation, Hunderte; Verfall-Job, PLAN §15.1). */
export const fetchCreatorAccounts = async (connection: Connection, program: BattleProgram): Promise<Omit<CreatorView, 'available'>[]> => {
  const accounts = await connection.getProgramAccounts(BATTLE_PROGRAM_ID, {
    filters: [{ memcmp: { offset: 0, bytes: disc('creator').toString('base64'), encoding: 'base64' as const } }],
  });
  return accounts.map((a) => {
    const c = program.coder.accounts.decode('creator', a.account.data);
    const owner = (c.owner as PublicKey).toBase58();
    return { tiktokUserId: big(c.tiktokUserId), owner: owner === PublicKey.default.toBase58() ? null : owner, accrued: big(c.accrued), claimed: big(c.claimed), swept: big(c.swept), lastAccrualTs: Number(c.lastAccrualTs) };
  });
};

/** Kontostände der Creator-Token-Konten in 100er-Blöcken (SPL-Layout: amount = u64 LE ab Byte 64). */
export const fetchCreatorBalances = async (connection: Connection, ids: bigint[]): Promise<Map<bigint, bigint>> => {
  const out = new Map<bigint, bigint>();
  for (let i = 0; i < ids.length; i += 100) {
    const slice = ids.slice(i, i + 100);
    const infos = await connection.getMultipleAccountsInfo(slice.map(creatorVaultPda));
    slice.forEach((id, j) => {
      const data = infos[j]?.data;
      out.set(id, data && data.length >= 72 ? data.readBigUInt64LE(64) : 0n);
    });
  }
  return out;
};
