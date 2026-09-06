// Creator-Profil per exaktem Handle über TikToks unsignierten Endpunkt api-live/user/room (funktioniert auch aus
// Rechenzentren, gemessen 06.09.2026). Liefert die stabile User-ID (int64 als String), Bilder, Follower, Bio und den
// Live-Status. Trust-Boundary: die Antwort wird validiert, nicht durchgereicht.
import { z } from 'zod';

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36';
const HANDLE = /^[a-z0-9._]{2,24}$/i;

const schema = z.object({
  statusCode: z.number().optional(),
  // user_not_found kommt als { statusCode: 19881007 } oder als { data: { prompts: '' } } ohne user
  data: z
    .object({
      user: z
        .object({
        id: z.union([z.string(), z.number()]).transform(String),
        secUid: z.string().optional(),
        uniqueId: z.string(),
        nickname: z.string().default(''),
        avatarThumb: z.string().optional(),
        avatarLarger: z.string().optional(),
        signature: z.string().optional(),
        verified: z.boolean().optional(),
        status: z.number().optional(),
        roomId: z.union([z.string(), z.number()]).transform(String).optional(),
        })
        .optional(),
      stats: z.object({ followerCount: z.number().optional(), followingCount: z.number().optional() }).optional(),
    })
    .optional(),
});

export interface TikTokProfile {
  userId: string;
  secUid: string | null;
  displayId: string;
  nickname: string;
  avatar: string | null;
  avatarLarge: string | null;
  followers: number | null;
  bio: string;
  verified: boolean;
  /** TikTok status 2 = live */
  live: boolean;
  roomId: string | null;
}

export const isValidHandle = (h: string): boolean => HANDLE.test(h);

/** null = Handle existiert nicht. Wirft bei Netz- oder Formatfehlern. */
export const fetchTikTokProfile = async (handle: string, fetchImpl: typeof fetch = fetch): Promise<TikTokProfile | null> => {
  const h = handle.replace(/^@/, '').trim().toLowerCase();
  if (!isValidHandle(h)) return null;
  const res = await fetchImpl(`https://www.tiktok.com/api-live/user/room/?aid=1988&uniqueId=${encodeURIComponent(h)}&sourceType=54`, {
    headers: { 'User-Agent': UA, Referer: 'https://www.tiktok.com/', Accept: 'application/json, text/plain, */*' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`tiktok user/room ${res.status}`);
  return parseTikTokProfile(await res.json());
};

/** Reine Abbildung der API-Antwort; exportiert für den Test. */
export const parseTikTokProfile = (json: unknown): TikTokProfile | null => {
  const p = schema.safeParse(json);
  if (!p.success) throw new Error(`tiktok user/room: unerwartetes Format (${p.error.issues[0]?.path.join('.')})`);
  const u = p.data.data?.user;
  if (!u) return null; // statusCode 19881007 = user_not_found
  return {
    userId: u.id,
    secUid: u.secUid ?? null,
    displayId: u.uniqueId,
    nickname: u.nickname,
    avatar: u.avatarThumb ?? null,
    avatarLarge: u.avatarLarger ?? u.avatarThumb ?? null,
    followers: p.data.data?.stats?.followerCount ?? null,
    bio: u.signature ?? '',
    verified: u.verified ?? false,
    live: u.status === 2,
    roomId: u.roomId && u.roomId !== '0' ? u.roomId : null,
  };
};
