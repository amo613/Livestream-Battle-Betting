// Verträge zwischen Web-Client und den Next-Route-Handlern. bigint reist als String.
// Der Lead implementiert build/faucet/portfolio/vault/leaderboard gegen genau diese Typen.

export type TxKind = 'buy' | 'sell' | 'claim' | 'create_session' | 'revoke_session' | 'deposit_lp' | 'withdraw_lp' | 'claim_lp_fees' | 'claim_creator';

export interface TxBuildBody {
  kind: TxKind;
  /** Haupt-Wallet des Nutzers (muss laut Identity-Token ihm gehören) */
  address: string;
  battleId?: string;
  side?: 'A' | 'B';
  /** Collateral (buy, deposit_lp) in e6 */
  amountE6?: string;
  /** Anteile (sell, withdraw_lp) in e6 */
  sharesE6?: string;
  /** Slippage-Schutz: Mindestausgabe in e6 (Anteile bei buy, tUSDC bei sell/withdraw) */
  minOutE6?: string;
  /** create_session: Pubkey des Browser-Keypairs; buy/sell: welcher Session-Key signiert */
  sessionPubkey?: string;
  expiresTs?: number;
  maxSpendE6?: string;
  /** claim_creator: TikTok-User-ID des Creators (PLAN §14); die Wallet muss der eingetragene Besitzer sein */
  creatorId?: string;
}

export interface TxBuildResponse {
  transaction: string; // base64, unsigniert
  lastValidBlockHeight: number;
  /** 'owner' → Privy signiert; 'session' → Browser-Keypair signiert lokal */
  signer: 'owner' | 'session';
  /** buy/sell: Quote aus dem On-Chain-Stand. out = Anteile (buy) bzw. Auszahlung nach Gebühr (sell), e6. */
  quote?: { outE6: string; feeE6: string };
}

export interface TxExecuteBody {
  signedTransaction: string;
  lastValidBlockHeight: number;
}

export interface TxExecuteResponse {
  signature: string;
  /** Bestand des Nutzers im berührten Markt nach der Transaktion (Chain-Stand); fehlt bei Session/Vault. */
  holdings?: PortfolioPosition[];
  /** bestätigter Trade aus den Programm-Events (Anteile, Collateral wie beim Nutzer gebucht); fehlt, wenn die Tx keinen Trade trug */
  trade?: { kind: 'buy' | 'sell' | 'claim'; side: 'A' | 'B'; sharesE6: string; collateralE6: string };
}

export interface FaucetResponse {
  ok: boolean;
  /** Bisher genutzte Grants im 6-h-Fenster (inkl. diesem) */
  grants: number;
}

export interface PortfolioPosition {
  battleId: string;
  side: 'A' | 'B';
  sharesE6: string;
  costBasisE6: string;
  /** null solange der Markt offen ist */
  claimableE6: string | null;
  claimed: boolean;
  marketStatus: 'open' | 'suspended' | 'resolved' | 'void';
  winner: 'A' | 'B' | null;
  /** Epoch-ms der Auflösung/des Voids; null solange offen. Steuert „awaiting payout“ gegen „claim“. */
  finalizedMs: number | null;
}

export interface TradeRecord {
  signature: string;
  battleId: string;
  side: 'A' | 'B';
  kind: 'buy' | 'sell' | 'claim';
  sharesE6: string;
  /** Kauf: gezahlt (inkl. Gebühr); Verkauf: erhalten (nach Gebühr); Claim: Auszahlung */
  collateralE6: string;
  priceBps: number;
  t: number;
}

export interface PortfolioResponse {
  positions: PortfolioPosition[];
  trades: TradeRecord[];
  /** realisiert je Battle (Verkäufe + Claims − Käufe), nur abgeschlossene Märkte ohne ausstehende Auszahlung */
  /** outcome = Rendite über alle Seiten (profit/loss), void = Erstattung */
  realized: { battleId: string; pnlE6: string; outcome: 'profit' | 'loss' | 'void'; voidReason: string | null }[];
  totalRealizedE6: string;
}

export interface VaultResponse {
  vault: {
    ownedLiquidityE6: string;
    totalLockedE6: string;
    totalSharesE6: string;
    feePoolE6: string;
    accFeePerShare: string;
    /** Σ Exposure offener Märkte; NAV = owned − openExposure */
    openExposureE6: string;
    minDepositE6: string;
    lockSeconds: number;
    maxUtilizationWithdrawBps: number;
  } | null;
  position: {
    sharesE6: string;
    principalE6: string;
    feeCheckpoint: string;
    feesClaimedE6: string;
    unlockTs: number;
  } | null;
  /** 7-Tage-APR in Prozent aus vault_snapshots, null ohne ausreichende Historie */
  apr7d: number | null;
  snapshots: { t: number; navPerShareE6: string }[];
}

export interface LeaderboardRow {
  rank: number;
  address: string;
  realizedPnlE6: string;
  trades: number;
  battles: number;
  /** > 0 Siege in Folge, < 0 Verluste in Folge, nach jüngstem abgeschlossenen Markt */
  streak: number;
}

export interface LeaderboardResponse {
  period: 'all' | 'week';
  rows: LeaderboardRow[];
}

/** Engine: GET {ws-origin}/api/battles/:id/history */
export interface HistoryResponse {
  battleId: string;
  history: { t: number; a: number; b: number }[];
  priceHistory: { t: number; pA: number }[];
}

// ---- Creator-Datenbank ----
export interface CreatorSummary {
  userId: string;
  displayId: string;
  nickname: string;
  avatar: string | null;
  avatarLarge: string | null;
  followers: number | null;
  bio: string;
  rating: number;
  battles: number;
  wins: number;
  /** Profil per Bio-Code verifiziert (PLAN §14) */
  verified: boolean;
}

/** Kontostand des Creator-Kontos von der Chain (PLAN §14); nur für den Besitzer sichtbar. */
export interface CreatorEarnings {
  /** eingetragene Besitzer-Wallet: sie signiert den Claim */
  ownerAddress: string;
  accruedE6: string;
  claimedE6: string;
  sweptE6: string;
  availableE6: string;
  /** Creator-Anteil der Gebühren der letzten 7 Tage aus den Trades (Statistik) */
  weekE6: string;
  lastAccrualMs: number | null;
  /** Verfall in Tagen ab jetzt, null ohne Guthaben */
  expiresInDays: number | null;
}

export interface ClaimCodeResponse {
  code: string;
  handle: string;
  creatorUserId: string;
  expiresMs: number;
}

export interface ClaimVerifyResponse {
  creatorUserId: string;
  handle: string;
  signature: string;
}

/** Verifiziertes Profil des eingeloggten Nutzers mit Guthaben (GET /api/creators/claim, Panel auf /account). */
export interface OwnedCreator {
  userId: string;
  displayId: string;
  nickname: string;
  verifiedMs: number | null;
  /** null, wenn die Chain gerade nicht lesbar war */
  earnings: CreatorEarnings | null;
}

export interface ClaimStatusResponse {
  owned: OwnedCreator[];
  pending: { handle: string; code: string; expiresMs: number; attempts: number } | null;
}

export interface CreatorPage {
  creator: CreatorSummary;
  /** Betrachter ist der eingetragene Besitzer: Guthaben und Claim liegen auf /account */
  isOwner: boolean;
  /** unverifiziert mit Guthaben: Verfall in Tagen (ohne Betrag, für alle sichtbar) */
  unclaimedExpiresInDays: number | null;
  /** Elo-Rang unter allen Creatorn mit Battles; null ohne Battle */
  rank: number | null;
  record: { wins: number; losses: number; voids: number; winRate: number | null; streak: number; avgScore: number | null };
  /** realisierter P&L des Betrachters auf Märkten dieses Creators; null ohne Trades */
  myPnlE6: string | null;
  battles: {
    battleId: string;
    detectedMs: number;
    status: 'running' | 'ended' | 'resolved' | 'void';
    outcome: 'win' | 'loss' | 'void' | null;
    myScore: number;
    oppScore: number;
    opponent: { displayId: string; nickname: string; avatar: string | null } | null;
    hadMarket: boolean;
  }[];
}
