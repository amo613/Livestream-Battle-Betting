// Server-Reads der Creator-Datenbank: Profil (DB, bei Bedarf frisch von TikTok), Bilanz aus unseren Battles,
// eigener P&L auf den Creator. Schlüssel ist die TikTok-User-ID; der Handle ist nur die Adresse der Seite.
import { fetchTikTokProfile, isValidHandle } from '@cbm/domain/tiktok/profile';
import { creatorRecord, outcomeFor } from '@cbm/domain/rating/record';
import { realizedByMarket, type RealizedMarket, type RealizedTrade } from '@cbm/domain/rules/realized';
import { battlesOfCreator, creatorByHandle, creatorRank, searchCreators, topCreators, tradesOf, upsertCreatorProfile, type CreatorRow } from '@cbm/db/queries/web';
import type { CreatorPage, CreatorSummary } from './api-types.ts';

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
});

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
  return {
    creator: summaryOf(c),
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
