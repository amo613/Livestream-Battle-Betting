// Verträge zwischen Web-Client und den Next-Route-Handlern. bigint reist als String.
// Der Lead implementiert build/faucet/portfolio/vault/leaderboard gegen genau diese Typen.

export type TxKind = 'buy' | 'sell' | 'claim' | 'create_session' | 'revoke_session' | 'deposit_lp' | 'withdraw_lp' | 'claim_lp_fees';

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
  /** Tick, gegen den bepreist wird — veralteter Tick wird vom Programm abgelehnt */
  tickId?: string;
  /** create_session: Pubkey des Browser-Keypairs; buy/sell: welcher Session-Key signiert */
  sessionPubkey?: string;
  expiresTs?: number;
  maxSpendE6?: string;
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
  realized: { battleId: string; pnlE6: string }[];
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
}

export interface LeaderboardResponse {
  rows: LeaderboardRow[];
}

/** Engine: GET {ws-origin}/api/battles/:id/history */
export interface HistoryResponse {
  battleId: string;
  history: { t: number; a: number; b: number }[];
  priceHistory: { t: number; pA: number }[];
}
