// Realisierter Gewinn je Markt aus den Trade-Zeilen (Käufe, Verkäufe, Claims). EINE Regel für Portfolio,
// Navi und Leaderboard: ein Markt zählt erst, wenn er abgeschlossen ist UND nichts mehr auszuzahlen ist.
// Vorher zählte ein offener Gewinn als Verlust (Kauf gebucht, Auszahlung noch nicht gecrankt; Befund 05.09.2026).

export interface RealizedTrade {
  market: string;
  side: 'A' | 'B';
  kind: 'buy' | 'sell' | 'claim';
  /** Käufe/Verkäufe: Anteile; Claims: ausgezahlte Anteile (Gewinnerseite) bzw. Erstattungsbetrag (Void) */
  shares: bigint;
  /** was beim Nutzer passiert ist: Kauf gezahlt, Verkauf erhalten, Claim ausgezahlt */
  collateral: bigint;
}

export interface RealizedMarket {
  status: 'open' | 'suspended' | 'resolved' | 'void';
  winner: 'A' | 'B' | null;
}

/** Steht auf diesem Markt noch eine Auszahlung aus? Gewinnerseite: Rest > geclaimt. Void: Rest > 0 und kein Claim. */
export const payoutPending = (trades: RealizedTrade[], market: RealizedMarket): boolean => {
  const held = (side: 'A' | 'B') =>
    trades.filter((t) => t.side === side && t.kind !== 'claim').reduce((s, t) => s + (t.kind === 'buy' ? t.shares : -t.shares), 0n);
  const claimed = trades.filter((t) => t.kind === 'claim');
  if (market.status === 'resolved' && market.winner) {
    const claimedShares = claimed.filter((t) => t.side === market.winner).reduce((s, t) => s + t.shares, 0n);
    return held(market.winner) > claimedShares;
  }
  if (market.status === 'void') return held('A') + held('B') > 0n && claimed.length === 0;
  return true; // offen oder ausgesetzt: noch nichts realisiert
};

/** Realisiert je Markt (Verkäufe + Claims − Käufe); Märkte mit ausstehender Auszahlung fehlen. */
export const realizedByMarket = (trades: RealizedTrade[], marketOf: (market: string) => RealizedMarket | undefined): Map<string, bigint> => {
  const byMarket = new Map<string, RealizedTrade[]>();
  for (const t of trades) byMarket.set(t.market, [...(byMarket.get(t.market) ?? []), t]);
  const out = new Map<string, bigint>();
  for (const [market, rows] of byMarket) {
    const m = marketOf(market);
    if (!m || payoutPending(rows, m)) continue;
    out.set(
      market,
      rows.reduce((s, t) => s + (t.kind === 'buy' ? -t.collateral : t.collateral), 0n),
    );
  }
  return out;
};
