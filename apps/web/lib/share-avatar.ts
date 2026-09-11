// Avatare für die Gewinn-Karte (PLAN §15.3): TikTok liefert signierte WebP-URLs, die nach wenigen Tagen ablaufen, und der
// Bild-Renderer (Satori) kann kein WebP. Also serverseitig holen, mit sharp nach PNG wandeln und als Data-URL einbetten.
// Abgelaufen (403), Timeout oder kaputt ⇒ null, die Karte zeigt dann den Buchstaben-Platzhalter.
import sharp from 'sharp';
import type { ShareCard, ShareCreator } from './share-card.ts';

const AVATAR_PX = 176;
const FETCH_TIMEOUT_MS = 3_000;

export const toPngDataUrl = async (bytes: Uint8Array): Promise<string> => {
  const png = await sharp(bytes).resize(AVATAR_PX, AVATAR_PX, { fit: 'cover' }).png().toBuffer();
  return `data:image/png;base64,${png.toString('base64')}`;
};

export const avatarDataUrl = async (url: string | null): Promise<string | null> => {
  if (!url) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok) return null;
    return await toPngDataUrl(new Uint8Array(await res.arrayBuffer()));
  } catch {
    return null;
  }
};

const embed = async (c: ShareCreator): Promise<ShareCreator> => ({ ...c, avatar: await avatarDataUrl(c.avatar) });

export const withAvatars = async (card: ShareCard): Promise<ShareCard> => {
  const [creatorA, creatorB] = await Promise.all([embed(card.creatorA), embed(card.creatorB)]);
  return { ...card, creatorA, creatorB };
};
