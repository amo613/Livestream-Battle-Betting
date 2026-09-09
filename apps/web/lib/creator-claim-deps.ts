// Echte Abhängigkeiten für den Verifikationsablauf (lib/creator-claim.ts): TikTok-Profil, DB, Keeper-Transaktion.
import { PublicKey } from '@solana/web3.js';
import { recordTradesFromChain } from '@cbm/db/ingest';
import { createKeeperOps } from '@cbm/domain/program/keeper-ops';
import { fetchTikTokProfile } from '@cbm/domain/tiktok/profile';
import { loadPayer } from '@cbm/domain/solana/payer';
import { bumpCreatorClaimAttempts, creatorById, creatorClaimOf, deleteCreatorClaim, setCreatorOwner, upsertCreatorClaim, upsertCreatorProfile } from '@cbm/db/queries/web';
import type { ClaimDeps } from './creator-claim.ts';
import { getProgram, usdcMint } from './program.ts';
import { getDevnetConnection } from './solana.ts';

export const claimDeps: ClaimDeps = {
  fetchProfile: (handle) => fetchTikTokProfile(handle),
  upsertProfile: (p, now) => upsertCreatorProfile({ userId: p.userId, displayId: p.displayId, nickname: p.nickname, avatar: p.avatar, avatarLarge: p.avatarLarge, secUid: p.secUid, followers: p.followers, bio: p.bio }, now),
  ownerOf: async (userId) => {
    const [c] = await creatorById(userId);
    return c?.ownerPrivyUser && c.ownerWallet ? { privyUser: c.ownerPrivyUser, wallet: c.ownerWallet } : null;
  },
  getClaim: (privyUser) => creatorClaimOf(privyUser),
  putClaim: (row) => upsertCreatorClaim(row),
  bumpAttempts: (privyUser) => bumpCreatorClaimAttempts(privyUser),
  deleteClaim: (privyUser) => deleteCreatorClaim(privyUser),
  // Keeper-Key liegt in der Web-App (Faucet); set_creator_owner ist Keeper- oder Admin-Sache
  setOwnerOnChain: async (userId, wallet) => {
    const connection = getDevnetConnection();
    const signature = await createKeeperOps(connection, getProgram(), loadPayer(), usdcMint()).setCreatorOwner(BigInt(userId), new PublicKey(wallet));
    // Wer sendet, schreibt: das CreatorOwnerSet-Event ins Read-Model (Historie), Fehler ändern nichts an der Chain
    await recordTradesFromChain(connection, signature).catch((err: unknown) => console.warn('[creators] owner event nicht gespeichert:', err instanceof Error ? err.message : err));
    return signature;
  },
  setOwnerInDb: (userId, privyUser, wallet, now) => setCreatorOwner(userId, privyUser, wallet, now),
};
