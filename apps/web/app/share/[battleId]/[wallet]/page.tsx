// Teilen-Seite der Gewinn-Karte (PLAN §15.3): das Bild, Link kopieren, Bild öffnen, auf X posten. Öffentlich; die Wallet
// steht in der URL, weil sie ohnehin on-chain sichtbar ist. Ohne Gewinn ⇒ 404.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ShareActions } from '../../../../features/share/share-actions.tsx';
import { fmtE6 } from '../../../../lib/fmt.ts';
import { readShareCard } from '../../../../lib/share-card.ts';
import { siteUrl } from '../../../../lib/site.ts';

export const dynamic = 'force-dynamic';

const valid = (battleId: string, wallet: string) => /^\d+$/.test(battleId) && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet);

export async function generateMetadata({ params }: { params: Promise<{ battleId: string; wallet: string }> }): Promise<Metadata> {
  const { battleId, wallet } = await params;
  const card = valid(battleId, wallet) ? await readShareCard(battleId, wallet) : null;
  const base = siteUrl();
  const title = card ? `+${fmtE6(card.pnlE6)} tUSDC on @${card.side === 'A' ? card.creatorA.displayId : card.creatorB.displayId}` : 'Battle Markets';
  const description = card ? `Won ${fmtE6(card.pnlE6)} tUSDC (+${(card.pnlBps / 100).toFixed(0)} %) on a TikTok LIVE battle. Play money on devnet.` : 'Live prediction markets on TikTok battles.';
  return {
    metadataBase: new URL(base),
    title,
    description,
    openGraph: { title, description, url: `${base}/share/${battleId}/${wallet}`, images: [`${base}/share/${battleId}/${wallet}/opengraph-image`] },
    twitter: { card: 'summary_large_image', title, description, images: [`${base}/share/${battleId}/${wallet}/opengraph-image`] },
  };
}

export default async function SharePage({ params }: { params: Promise<{ battleId: string; wallet: string }> }) {
  const { battleId, wallet } = await params;
  const card = valid(battleId, wallet) ? await readShareCard(battleId, wallet) : null;
  if (!card) notFound();
  const base = siteUrl();
  const url = `${base}/share/${battleId}/${wallet}`;
  const image = `${url}/opengraph-image`;
  const winner = card.side === 'A' ? card.creatorA : card.creatorB;
  return (
    <main style={{ maxWidth: 1000 }}>
      <h1 className="display display-l" style={{ marginBottom: 18 }}>
        Your win
      </h1>
      <div className="meta" style={{ marginBottom: 14 }}>
        +{fmtE6(card.pnlE6)} tUSDC on @{winner.displayId} · <Link href={`/b/${battleId}`}>battle</Link>
      </div>
      <img src={image} alt="Win card" width={1200} height={630} style={{ width: '100%', height: 'auto', display: 'block', border: '1px solid var(--line)' }} />
      <ShareActions url={url} image={image} text={`Won +${fmtE6(card.pnlE6)} tUSDC on @${winner.displayId}'s TikTok battle (+${(card.pnlBps / 100).toFixed(0)} %)`} />
    </main>
  );
}
