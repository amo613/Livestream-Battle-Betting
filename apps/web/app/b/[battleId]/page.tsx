import type { Metadata } from 'next';
import { BattleView } from '../../../features/battle/battle-view.tsx';
import { primaryViewerWallet } from '../../../features/account/wallets.ts';
import { fetchBattleState } from '../../../lib/engine.ts';
import { readHoldingsForBattle } from '../../../lib/positions.ts';
import { readShareCard } from '../../../lib/share-card.ts';
import { sessionViewer } from '../../../lib/session.ts';

export const metadata: Metadata = { title: 'Battle' };

export default async function BattlePage({ params }: { params: Promise<{ battleId: string }> }) {
  const [{ battleId }, viewer] = await Promise.all([params, sessionViewer()]);
  const wallet = viewer ? primaryViewerWallet(viewer.wallets) : null;
  // Bestand von der Chain, bevor die Seite rendert (Demo-Battle hat keine numerische ID und keinen Markt).
  const addresses = viewer?.wallets.map((w) => w.address) ?? [];
  const numeric = /^\d+$/.test(battleId);
  // Erstzustand von der Engine (intern, PLAN §15.6), Bestand von der Chain und Gewinn-Karte (PLAN §15.3) parallel, nicht nacheinander
  const [initialState, holdings, canShare] = await Promise.all([
    numeric ? fetchBattleState(battleId) : Promise.resolve(null),
    addresses.length && numeric
      ? readHoldingsForBattle(BigInt(battleId), addresses).catch((err) => {
          console.warn('[battle] holdings unreadable:', err);
          return [];
        })
      : Promise.resolve([]),
    wallet && numeric ? readShareCard(battleId, wallet.address).then((c) => c !== null).catch(() => false) : Promise.resolve(false),
  ]);
  return (
    <main className="bleed">
      <BattleView battleId={battleId} viewerAddress={wallet?.address ?? null} initialHoldings={holdings} initialState={initialState} canShare={canShare} />
    </main>
  );
}
