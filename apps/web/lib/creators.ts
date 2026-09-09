// Server-Reads der Creator-Datenbank: Profil (DB, bei Bedarf frisch von TikTok), Bilanz aus unseren Battles,
// eigener P&L auf den Creator. Schlüssel ist die TikTok-User-ID; der Handle ist nur die Adresse der Seite.
import { fetchTikTokProfile, isValidHandle } from '@cbm/domain/tiktok/profile';
import { creatorRecord, outcomeFor } from '@cbm/domain/rating/record';
import { realizedByMarket, type RealizedMarket, type RealizedTrade } from '@cbm/domain/rules/realized';
import { battlesOfCreator, creatorByHandle, creatorFeesSince, creatorRank, creatorsOwnedBy, searchCreators, topCreators, tradesOf, upsertCreatorProfile, type CreatorRow } from '@cbm/db/queries/web';
import { CREATOR_EXPIRY_S } from '@cbm/domain/program/constants';
import { fetchCreator } from '@cbm/domain/program/reader';
import type { CreatorEarnings, CreatorPage, CreatorSummary, OwnedCreator } from './api-types.ts';
import { getProgram } from './program.ts';
import { getDevnetConnection } from './solana.ts';

/** Profil höchstens einmal am Tag bei TikTok erneuern; die Bilanz kommt immer aus unseren Daten. */
const PROFILE_TTL_MS = 86_400_000;

const summaryOf = (c: CreatorRow): CreatorSummary => ({
  userId: c.userId,
  displayId: c.displayId,
  nickname: c.nickname,
  avatar: c.avatar,
  avatarLarge: c.avatarLarge,
  followers: c.followers,
  bio: c.bio ?? '',
  rating: Math.round(c.rating),
  battles: c.battles,
  wins: c.wins,
  verified: !!c.ownerWallet,
});

/** Verfall in Tagen ab jetzt (PLAN §14: 180 Tage nach der letzten Gutschrift); null ohne Guthaben. */
export const expiresInDays = (lastAccrualTs: number, availableE6: bigint, nowMs: number): number | null =>
  availableE6 > 0n && lastAccrualTs > 0 ? Math.max(0, Math.ceil((lastAccrualTs + CREATOR_EXPIRY_S - nowMs / 1000) / 86_400)) : null;

/** Verifizierte Profile eines Nutzers mit Guthaben von der Chain (Panel auf /account). Chain nicht lesbar ⇒ earnings null. */
export const readOwnedCreators = async (privyUser: string): Promise<OwnedCreator[]> => {
  const now = Date.now();
  const rows = await creatorsOwnedBy(privyUser);
  return Promise.all(
    rows.map(async (c): Promise<OwnedCreator> => {
      const base = { userId: c.userId, displayId: c.displayId, nickname: c.nickname, verifiedMs: c.verifiedMs };
      if (!c.ownerWallet) return { ...base, earnings: null };
      try {
        const [onChain, week] = await Promise.all([fetchCreator(getDevnetConnection(), getProgram(), BigInt(c.userId)), creatorFeesSince(c.userId, now - 7 * 86_400_000)]);
        const earnings: CreatorEarnings = {
          ownerAddress: c.ownerWallet,
          accruedE6: (onChain?.accrued ?? 0n).toString(),
          claimedE6: (onChain?.claimed ?? 0n).toString(),
          sweptE6: (onChain?.swept ?? 0n).toString(),
          availableE6: (onChain?.available ?? 0n).toString(),
          weekE6: week.toString(),
          lastAccrualMs: onChain?.lastAccrualTs ? onChain.lastAccrualTs * 1000 : null,
          expiresInDays: onChain ? expiresInDays(onChain.lastAccrualTs, onChain.available, now) : null,
        };
        return { ...base, earnings };
      } catch (err) {
        console.warn('[creators] chain read failed:', err instanceof Error ? err.message : err);
        return { ...base, earnings: null };
      }
    }),
  );
};

/** Frisches Profil von TikTok in die DB; null, wenn es den Handle nicht gibt. */
const refreshFromTikTok = async (handle: string): Promise<CreatorRow | null> => {
  const p = await fetchTikTokProfile(handle);
  if (!p) return null;
  await upsertCreatorProfile({ userId: p.userId, displayId: p.displayId, nickname: p.nickname, avatar: p.avatar, avatarLarge: p.avatarLarge, secUid: p.secUid, followers: p.followers, bio: p.bio }, Date.now());
  return (await creatorByHandle(p.displayId))[0] ?? null;
};

/** Creator per Handle: bekannt und frisch ⇒ DB; sonst TikTok (auch für Handles, die wir nie in einem Battle sahen). */
export const findCreator = async (handle: string): Promise<CreatorRow | null> => {
  const h = handle.replace(/^@/, '').toLowerCase();
  if (!isValidHandle(h)) return null;
  const known = (await creatorByHandle(h))[0] ?? null;
  if (known && known.profileSeenMs && Date.now() - known.profileSeenMs < PROFILE_TTL_MS) return known;
  try {
    return (await refreshFromTikTok(h)) ?? known;
  } catch (err) {
    console.warn('[creators] TikTok-Profil nicht erreichbar:', err instanceof Error ? err.message : err);
    return known; // bekannte Zeile schlägt Fehler; unbekannt bleibt unbekannt
  }
};

export const searchCreatorSummaries = async (q: string): Promise<CreatorSummary[]> => (q.trim().length < 2 ? [] : (await searchCreators(q.trim())).map(summaryOf));

export const readTopCreators = async (): Promise<CreatorSummary[]> => (await topCreators(50)).map(summaryOf);

export const readCreatorPage = async (handle: string, addresses: string[]): Promise<CreatorPage | null> => {
  const c = await findCreator(handle);
  if (!c) return null;
  const rows = await battlesOfCreator(c.userId, 20);
  const record = creatorRecord(
    rows.map((r) => ({ creatorA: r.battle.creatorA, creatorB: r.battle.creatorB, status: r.battle.status, winner: r.battle.winner as 'A' | 'B' | null, finalScoreA: r.battle.finalScoreA, finalScoreB: r.battle.finalScoreB })),
    c.userId,
  );
  const rank = c.battles > 0 ? await creatorRank(c.rating) : null;
  // eigener realisierter P&L auf Märkten dieses Creators (dieselbe Regel wie Portfolio und Leaderboard)
  let myPnlE6: string | null = null;
  if (addresses.length) {
    const marketOf = new Map(rows.filter((r) => r.market).map((r) => [r.market!.pubkey, { status: r.market!.status, winner: r.market!.winner } as RealizedMarket]));
    const trades = (await tradesOf(addresses)).filter((t) => marketOf.has(t.market));
    if (trades.length) myPnlE6 = [...realizedByMarket(trades as RealizedTrade[], (m) => marketOf.get(m)).values()].reduce((a, b) => a + b, 0n).toString();
  }
  // Creator-Beteiligung (PLAN §14): die Seite ist öffentlich; Guthaben und Claim liegen auf /account (readOwnedCreators).
  // Nur für unverifizierte Profile wird der Chain-Stand gelesen, für den Verfall-Hinweis ohne Betrag.
  const now = Date.now();
  const onChain = c.ownerWallet ? null : await fetchCreator(getDevnetConnection(), getProgram(), BigInt(c.userId)).catch(() => null);
  const unclaimedExpiresInDays = onChain ? expiresInDays(onChain.lastAccrualTs, onChain.available, now) : null;
  return {
    creator: summaryOf(c),
    isOwner: !!c.ownerWallet && addresses.includes(c.ownerWallet),
    unclaimedExpiresInDays,
    rank,
    record,
    myPnlE6,
    battles: rows.map((r) => {
      const meA = r.battle.creatorA === c.userId;
      const opp = meA ? r.creatorB : r.creatorA;
      return {
        battleId: r.battle.battleId,
        detectedMs: r.battle.detectedMs,
        status: r.battle.status as CreatorPage['battles'][number]['status'],
        outcome: outcomeFor({ creatorA: r.battle.creatorA, creatorB: r.battle.creatorB, status: r.battle.status, winner: r.battle.winner as 'A' | 'B' | null, finalScoreA: r.battle.finalScoreA, finalScoreB: r.battle.finalScoreB }, c.userId),
        myScore: meA ? r.battle.finalScoreA : r.battle.finalScoreB,
        oppScore: meA ? r.battle.finalScoreB : r.battle.finalScoreA,
        opponent: opp ? { displayId: opp.displayId, nickname: opp.nickname, avatar: opp.avatar } : null,
        hadMarket: !!r.market,
      };
    }),
  };
};
