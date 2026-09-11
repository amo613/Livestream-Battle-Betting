// Open-Graph-Bild der Gewinn-Karte (PLAN §15.3): 1200 × 630, Satori über Next ImageResponse, Schriften aus assets/fonts.
// Das Bild wird fertig gerendert, bevor die Antwort geht: ein Render-Fehler (unbekannte Zeichen, kaputter Avatar) ergibt
// das neutrale Ersatzbild statt einer abgebrochenen Antwort (11.09.2026: 502 auf Railway bei arabischem Namen).
import { ImageResponse } from 'next/og';
import { CARD_H, CARD_W, CardImage } from '../../../../features/share/card-image.tsx';
import { withAvatars } from '../../../../lib/share-avatar.ts';
import { readShareCard } from '../../../../lib/share-card.ts';
import { shareFonts } from '../../../../lib/share-fonts.ts';
import { siteUrl } from '../../../../lib/site.ts';

export const runtime = 'nodejs';
export const alt = 'Battle Markets win card';
export const size = { width: CARD_W, height: CARD_H };
export const contentType = 'image/png';

export default async function Image({ params }: { params: Promise<{ battleId: string; wallet: string }> }) {
  const { battleId, wallet } = await params;
  const card = /^\d+$/.test(battleId) && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet) ? await readShareCard(battleId, wallet) : null;
  const f = shareFonts();
  const fonts = [
    { name: 'Archivo Narrow', data: f.archivoNarrow700, weight: 700 as const, style: 'normal' as const },
    { name: 'Archivo', data: f.archivo900, weight: 900 as const, style: 'normal' as const },
    { name: 'Martian Mono', data: f.mono400, weight: 400 as const, style: 'normal' as const },
    { name: 'Martian Mono', data: f.mono700, weight: 700 as const, style: 'normal' as const },
  ];
  const png = async (node: React.ReactElement) => Buffer.from(await new ImageResponse(node, { ...size, fonts }).arrayBuffer());
  const empty = () => png(<div style={{ display: 'flex', width: CARD_W, height: CARD_H, background: '#0a0a09', color: '#57534e', alignItems: 'center', justifyContent: 'center', fontFamily: 'Martian Mono', fontSize: 28 }}>No win to show</div>);
  let body: Buffer;
  try {
    body = card ? await png(<CardImage card={await withAvatars(card)} siteUrl={siteUrl()} />) : await empty();
  } catch (e) {
    console.error(`[share] card ${battleId} render failed: ${e instanceof Error ? e.message : String(e)}`);
    body = await empty();
  }
  return new Response(new Uint8Array(body), { headers: { 'content-type': contentType, 'cache-control': 'public, max-age=300' } });
}
