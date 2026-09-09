import { describe, expect, it, vi } from 'vitest';
import type { TikTokProfile } from '@cbm/domain/tiktok/profile';
import { CLAIM_MAX_ATTEMPTS } from '@cbm/domain/tiktok/verify';
import { isTikTokId, startClaim, verifyClaim, type ClaimDeps, type ClaimRecord } from './creator-claim.ts';

const WALLET = 'A5u8zXokDHLiV7DxEhZAXZJUPzKpZNFi3Uw2kFKXG3BZ';
const profile = (over: Partial<TikTokProfile> = {}): TikTokProfile => ({ userId: '42', secUid: null, displayId: 'hozan', nickname: 'Hozan', avatar: null, avatarLarge: null, followers: 10, bio: 'hi', verified: false, live: false, roomId: null, ...over });

const fakeDeps = (bio: string | ((h: string) => TikTokProfile | null), owner: { privyUser: string; wallet: string } | null = null) => {
  let claim: ClaimRecord | null = null;
  const d: ClaimDeps = {
    fetchProfile: vi.fn(async (h: string) => (typeof bio === 'function' ? bio(h) : h === 'nope' ? null : profile({ bio }))),
    upsertProfile: vi.fn(async () => undefined),
    ownerOf: vi.fn(async () => owner),
    getClaim: vi.fn(async () => (claim ? { ...claim } : null)), // Snapshot wie aus der DB, nicht die mutierte Referenz
    putClaim: vi.fn(async (row) => void (claim = { ...row, attempts: 0 })),
    bumpAttempts: vi.fn(async () => void (claim && (claim.attempts += 1))),
    deleteClaim: vi.fn(async () => void (claim = null)),
    setOwnerOnChain: vi.fn(async () => 'sig-owner'),
    setOwnerInDb: vi.fn(async () => undefined),
  };
  return { d, claim: () => claim };
};

describe('creator claim', () => {
  it('Schritt 1: Code für ein existierendes, freies Profil; 30 min gültig; unbekannter Handle 404; fremdes Profil 409', async () => {
    const { d, claim } = fakeDeps('hi');
    const r = await startClaim('user-1', '@Hozan', 1_000, d);
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error();
    expect(r.code).toMatch(/^cbm-[a-z2-9]{8}$/);
    expect(r.expiresMs).toBe(1_000 + 30 * 60_000);
    expect(claim()?.creatorUserId).toBe('42');
    expect(d.fetchProfile).toHaveBeenCalledWith('hozan');
    expect((await startClaim('user-1', 'nope', 1_000, d)).ok).toBe(false);
    const taken = fakeDeps('hi', { privyUser: 'someone-else', wallet: 'W' });
    expect(await startClaim('user-1', 'hozan', 1_000, taken.d)).toMatchObject({ ok: false, status: 409 });
    // eigenes, schon verifiziertes Profil darf erneut (z. B. Wallet wechseln)
    const mine = fakeDeps('hi', { privyUser: 'user-1', wallet: 'W' });
    expect((await startClaim('user-1', 'hozan', 1_000, mine.d)).ok).toBe(true);
  });

  it('Schritt 2: Code in der Bio ⇒ Besitzer on-chain und in der DB, Claim gelöscht', async () => {
    let bio = 'nothing here';
    const { d, claim } = fakeDeps(() => profile({ bio }));
    const start = await startClaim('user-1', 'hozan', 1_000, d);
    if (!start.ok) throw new Error();
    const miss = await verifyClaim('user-1', WALLET, 2_000, d);
    expect(miss).toMatchObject({ ok: false, status: 400, attemptsLeft: CLAIM_MAX_ATTEMPTS - 1 });
    expect(d.setOwnerOnChain).not.toHaveBeenCalled();
    bio = `Streamer · ${start.code.toUpperCase()} · Berlin`;
    const hit = await verifyClaim('user-1', WALLET, 3_000, d);
    expect(hit).toEqual({ ok: true, creatorUserId: '42', handle: 'hozan', signature: 'sig-owner' });
    expect(d.setOwnerOnChain).toHaveBeenCalledWith('42', WALLET);
    expect(d.setOwnerInDb).toHaveBeenCalledWith('42', 'user-1', WALLET, 3_000);
    expect(claim()).toBeNull();
    expect(await verifyClaim('user-1', WALLET, 4_000, d)).toMatchObject({ ok: false, status: 400 }); // kein Claim mehr
  });

  it('abgelaufener Code, 5 Fehlversuche, Handle inzwischen anderer Account, Profil nicht erreichbar', async () => {
    const { d } = fakeDeps('no code');
    await startClaim('user-1', 'hozan', 1_000, d);
    expect(await verifyClaim('user-1', WALLET, 1_000 + 30 * 60_000 + 1, d)).toMatchObject({ ok: false, error: expect.stringMatching(/expired/) });
    for (let i = 0; i < CLAIM_MAX_ATTEMPTS; i++) expect((await verifyClaim('user-1', WALLET, 2_000, d)).ok).toBe(false);
    expect(await verifyClaim('user-1', WALLET, 2_000, d)).toMatchObject({ ok: false, status: 429 });
    expect(d.fetchProfile).toHaveBeenCalledTimes(1 + CLAIM_MAX_ATTEMPTS); // Start + 5 Prüfungen, der 6. Versuch ruft TikTok nicht mehr
    const swapped = fakeDeps((h) => (h === 'hozan' ? profile({ userId: '99', bio: 'cbm-anything' }) : null));
    await startClaim('u', 'hozan', 1, swapped.d);
    (swapped.d.fetchProfile as ReturnType<typeof vi.fn>).mockResolvedValueOnce(profile({ userId: '77', bio: 'x' }));
    expect(await verifyClaim('u', WALLET, 2, swapped.d)).toMatchObject({ ok: false, status: 409 });
    const down = fakeDeps('x');
    await startClaim('u', 'hozan', 1, down.d);
    (down.d.fetchProfile as ReturnType<typeof vi.fn>).mockResolvedValueOnce(null);
    expect(await verifyClaim('u', WALLET, 2, down.d)).toMatchObject({ ok: false, status: 404 });
  });
  it('Trust-Boundary: unbrauchbare TikTok-ID und ungültige Wallet werden abgelehnt, bevor etwas auf die Chain geht', async () => {
    expect(isTikTokId('7683501805501811488')).toBe(true);
    expect(isTikTokId('0')).toBe(false);
    expect(isTikTokId('abc')).toBe(false);
    expect(isTikTokId('99999999999999999999')).toBe(false); // > u64
    const bad = fakeDeps(() => profile({ userId: 'not-a-number', bio: 'x' }));
    expect(await startClaim('u', 'hozan', 1, bad.d)).toMatchObject({ ok: false, status: 502 });
    const { d } = fakeDeps('hi');
    const start = await startClaim('u', 'hozan', 1, d);
    if (!start.ok) throw new Error();
    (d.fetchProfile as ReturnType<typeof vi.fn>).mockResolvedValueOnce(profile({ bio: start.code }));
    expect(await verifyClaim('u', 'not-a-pubkey', 2, d)).toMatchObject({ ok: false, status: 400 });
    expect(d.setOwnerOnChain).not.toHaveBeenCalled();
  });
});
