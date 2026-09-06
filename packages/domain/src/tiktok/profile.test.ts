import { describe, expect, it } from 'vitest';
import { isValidHandle, parseTikTokProfile } from './profile.ts';

describe('TikTok profile', () => {
  it('bildet die api-live/user/room-Antwort auf das Profil ab (live, Bilder, Follower)', () => {
    const p = parseTikTokProfile({
      data: {
        user: { id: 5831967, secUid: 'MS4w', uniqueId: 'charlidamelio', nickname: 'charli', avatarThumb: 't.jpg', avatarLarger: 'l.jpg', signature: 'hi', verified: true, status: 2, roomId: '7652613286029986574' },
        stats: { followerCount: 159378054, followingCount: 1441 },
      },
    });
    expect(p).toEqual({ userId: '5831967', secUid: 'MS4w', displayId: 'charlidamelio', nickname: 'charli', avatar: 't.jpg', avatarLarge: 'l.jpg', followers: 159378054, bio: 'hi', verified: true, live: true, roomId: '7652613286029986574' });
  });
  it('offline ⇒ live false, roomId 0 ⇒ null; unbekannter Nutzer ⇒ null', () => {
    const p = parseTikTokProfile({ data: { user: { id: '1', uniqueId: 'x', status: 4, roomId: '0' } } });
    expect(p?.live).toBe(false);
    expect(p?.roomId).toBeNull();
    expect(parseTikTokProfile({ statusCode: 19881007, message: 'user_not_found' })).toBeNull();
    expect(parseTikTokProfile({ data: { prompts: '' }, statusCode: 19881007 })).toBeNull();
  });
  it('unerwartetes Format wirft statt zu raten', () => {
    expect(() => parseTikTokProfile({ data: { user: { uniqueId: 'x' } } })).toThrow(/unerwartetes Format/); // id fehlt
  });
  it('Handle-Regel: 2 bis 24 Zeichen aus Buchstaben, Ziffern, Punkt, Unterstrich', () => {
    expect(isValidHandle('hozankhder33')).toBe(true);
    expect(isValidHandle('a')).toBe(false);
    expect(isValidHandle('has space')).toBe(false);
  });
});
