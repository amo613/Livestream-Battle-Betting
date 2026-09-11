import type { Metadata } from 'next';
import { BattleView } from '../../../features/battle/battle-view.tsx';
import { primaryViewerWallet } from '../../../features/account/wallets.ts';
import { readHoldingsForBattle } from '../../../lib/positions.ts';
import { readShareCard } from '../../../lib/share-card.ts';
import { sessionViewer } from '../../../lib/session.ts';

export const metadata: Metadata = { title: 'Battle' };

export default async function BattlePage({ params }: { params: Promise<{ battleId: string }> }) {
  const [{ battleId }, viewer] = await Promise.all([params, sessionViewer()]);
  const wallet = viewer ? primaryViewerWallet(viewer.wallets) : null;
  // Bestand von der Chain, bevor die Seite rendert (Demo-Battle hat keine numerische ID und keinen Markt).
  const addresses = viewer?.wallets.map((w) => w.address) ?? [];
  const holdings =
    addresses.length && /^\d+$/.test(battleId)
      ? await readHoldingsForBattle(BigInt(battleId), addresses).catch((err) => {
          console.warn('[battle] holdings unreadable:', err);
          return [];
        })
      : [];
  // Gewinn-Karte (PLAN §15.3): aus den Trades, damit der Link auch nach der Auszahlung bleibt (Position ist dann geschlossen)
  const canShare = wallet && /^\d+$/.test(battleId) ? (await readShareCard(battleId, wallet.address).catch(() => null)) !== null : false;
  return (
    <main className="bleed">
      <BattleView battleId={battleId} viewerAddress={wallet?.address ?? null} initialHoldings={holdings} canShare={canShare} />
    </main>
  );
}
