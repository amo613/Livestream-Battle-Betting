import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { toPngDataUrl } from './share-avatar.ts';

describe('share avatar', () => {
  it('WebP 100 × 100 ⇒ PNG-Data-URL 176 × 176', async () => {
    const webp = await sharp({ create: { width: 100, height: 100, channels: 3, background: '#ff5c3a' } }).webp().toBuffer();
    const url = await toPngDataUrl(new Uint8Array(webp));
    expect(url.startsWith('data:image/png;base64,')).toBe(true);
    const meta = await sharp(Buffer.from(url.slice('data:image/png;base64,'.length), 'base64')).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['png', 176, 176]);
  });
});
