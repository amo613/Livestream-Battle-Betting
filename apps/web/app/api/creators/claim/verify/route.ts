// POST /api/creators/claim/verify: Bio abrufen, Code prüfen, Besitzer setzen (PLAN §14). 5 Prüfungen je 30 min je Nutzer.
import { jsonError, withErrors } from '../../../../../lib/api-helpers.ts';
import { claimLimiter } from '../../../../../lib/arcjet.ts';
import { getViewer } from '../../../../../lib/auth.ts';
import { primaryViewerWallet } from '../../../../../features/account/wallets.ts';
import { verifyClaim } from '../../../../../lib/creator-claim.ts';
import { claimDeps } from '../../../../../lib/creator-claim-deps.ts';
import type { ClaimVerifyResponse } from '../../../../../lib/api-types.ts';

export const dynamic = 'force-dynamic';

export const POST = withErrors(async (request) => {
  const viewer = await getViewer(request);
  if (!viewer) return jsonError(401, 'Not signed in');
  const wallet = primaryViewerWallet(viewer.wallets);
  if (!wallet) return jsonError(400, 'No Solana wallet on this account');
  const decision = await claimLimiter.protect(request, { userId: viewer.userId, requested: 1 });
  if (decision.isDenied()) return decision.reason.isRateLimit() ? jsonError(429, 'Too many verification attempts. Wait 30 minutes') : jsonError(403, 'Request blocked');
  const r = await verifyClaim(viewer.userId, wallet.address, Date.now(), claimDeps);
  if (!r.ok) return jsonError(r.status, r.attemptsLeft != null ? `${r.error} (${r.attemptsLeft} attempts left)` : r.error);
  const res: ClaimVerifyResponse = { creatorUserId: r.creatorUserId, handle: r.handle, signature: r.signature };
  return Response.json(res);
});
