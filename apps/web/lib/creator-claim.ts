// Profil-Verifikation (PLAN §14): Code in die TikTok-Bio, dann prüfen. Reine Ablaufregeln mit injizierten
// Abhängigkeiten (DB, Profil-Abruf, Keeper-Transaktion), damit die Routen dünn bleiben und die Regeln getestet sind.
import type { TikTokProfile } from '@cbm/domain/tiktok/profile';
import { CLAIM_CODE_TTL_MS, CLAIM_MAX_ATTEMPTS, bioHasCode, newClaimCode } from '@cbm/domain/tiktok/verify';

export interface ClaimRecord {
  privyUser: string;
  creatorUserId: string;
  handle: string;
  code: string;
  expiresMs: number;
  attempts: number;
}

export interface ClaimDeps {
  /** exakter Handle bei TikTok; null = gibt es nicht */
  fetchProfile: (handle: string) => Promise<TikTokProfile | null>;
  /** Profil in `creators` anlegen oder auffrischen */
  upsertProfile: (p: TikTokProfile, now: number) => Promise<unknown>;
  /** Besitzer laut DB: null = frei */
  ownerOf: (creatorUserId: string) => Promise<{ privyUser: string; wallet: string } | null>;
  getClaim: (privyUser: string) => Promise<ClaimRecord | null>;
  putClaim: (row: Omit<ClaimRecord, 'attempts'>) => Promise<unknown>;
  bumpAttempts: (privyUser: string) => Promise<unknown>;
  deleteClaim: (privyUser: string) => Promise<unknown>;
  /** Besitzer on-chain setzen (set_creator_owner, Keeper signiert); liefert die Signatur */
  setOwnerOnChain: (creatorUserId: string, wallet: string) => Promise<string>;
  setOwnerInDb: (creatorUserId: string, privyUser: string, wallet: string, now: number) => Promise<unknown>;
}

/** TikTok-User-ID: int64 als Dezimalstring (Trust-Boundary, wird als u64 auf die Chain geschrieben). */
export const isTikTokId = (s: string): boolean => /^[1-9]\d{0,19}$/.test(s) && BigInt(s) < 2n ** 64n;
/** Solana-Pubkey in base58 (32 Byte ⇒ 32 bis 44 Zeichen). */
export const isBase58Pubkey = (s: string): boolean => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);

export type ClaimStart = { ok: true; code: string; handle: string; creatorUserId: string; expiresMs: number } | { ok: false; status: number; error: string };
export type ClaimVerify = { ok: true; creatorUserId: string; handle: string; signature: string } | { ok: false; status: number; error: string; attemptsLeft?: number };

/** Schritt 1: Code ausstellen. Prüft nur, dass es das Profil gibt und niemand anderem gehört; kein Versuch wird gezählt. */
export const startClaim = async (privyUser: string, handle: string, now: number, d: ClaimDeps): Promise<ClaimStart> => {
  const h = handle.replace(/^@/, '').trim().toLowerCase();
  const profile = await d.fetchProfile(h);
  if (!profile) return { ok: false, status: 404, error: 'No TikTok creator with this handle' };
  if (!isTikTokId(profile.userId)) return { ok: false, status: 502, error: 'TikTok returned an unexpected profile id' };
  const owner = await d.ownerOf(profile.userId);
  if (owner && owner.privyUser !== privyUser) return { ok: false, status: 409, error: 'This profile is already claimed by another account' };
  await d.upsertProfile(profile, now);
  const code = newClaimCode();
  const expiresMs = now + CLAIM_CODE_TTL_MS;
  await d.putClaim({ privyUser, creatorUserId: profile.userId, handle: profile.displayId, code, expiresMs });
  return { ok: true, code, handle: profile.displayId, creatorUserId: profile.userId, expiresMs };
};

/** Schritt 2: Bio abrufen, Code prüfen, Besitzer setzen (Chain zuerst, dann DB), Claim löschen. */
export const verifyClaim = async (privyUser: string, wallet: string, now: number, d: ClaimDeps): Promise<ClaimVerify> => {
  const claim = await d.getClaim(privyUser);
  if (!claim) return { ok: false, status: 400, error: 'Request a verification code first' };
  if (claim.expiresMs < now) return { ok: false, status: 400, error: 'The code expired. Request a new one' };
  if (claim.attempts >= CLAIM_MAX_ATTEMPTS) return { ok: false, status: 429, error: 'Too many attempts. Wait 30 minutes, then request a new code' };
  await d.bumpAttempts(privyUser);
  const attemptsLeft = CLAIM_MAX_ATTEMPTS - claim.attempts - 1;
  const profile = await d.fetchProfile(claim.handle);
  if (!profile) return { ok: false, status: 404, error: 'TikTok profile not reachable right now. Try again in a moment', attemptsLeft };
  if (!isTikTokId(profile.userId)) return { ok: false, status: 502, error: 'TikTok returned an unexpected profile id', attemptsLeft };
  if (!isBase58Pubkey(wallet)) return { ok: false, status: 400, error: 'No valid Solana wallet on this account' };
  if (profile.userId !== claim.creatorUserId) return { ok: false, status: 409, error: 'This handle now belongs to a different TikTok account. Request a new code', attemptsLeft };
  if (!bioHasCode(profile.bio, claim.code)) return { ok: false, status: 400, error: `Code not found in the bio of @${claim.handle} yet. Save the bio, wait a few seconds, then try again`, attemptsLeft };
  const owner = await d.ownerOf(profile.userId);
  if (owner && owner.privyUser !== privyUser) return { ok: false, status: 409, error: 'This profile is already claimed by another account' };
  const signature = await d.setOwnerOnChain(profile.userId, wallet);
  await d.setOwnerInDb(profile.userId, privyUser, wallet, now);
  await d.upsertProfile(profile, now);
  await d.deleteClaim(privyUser);
  return { ok: true, creatorUserId: profile.userId, handle: profile.displayId, signature };
};
