// GET /api/creators/claim: verifizierte Profile des eingeloggten Nutzers und der laufende Verifikationsversuch (PLAN §14).
import { creatorClaimOf, creatorsOwnedBy } from '@cbm/db/queries/web';
import { jsonError, withErrors } from '../../../../lib/api-helpers.ts';
import { getViewer } from '../../../../lib/auth.ts';

export const dynamic = 'force-dynamic';

export const GET = withErrors(async (request) => {
  const viewer = await getViewer(request);
  if (!viewer) return jsonError(401, 'Not signed in');
  const [owned, claim] = await Promise.all([creatorsOwnedBy(viewer.userId), creatorClaimOf(viewer.userId)]);
  return Response.json({
    owned: owned.map((c) => ({ userId: c.userId, displayId: c.displayId, nickname: c.nickname, verifiedMs: c.verifiedMs })),
    pending: claim && claim.expiresMs > Date.now() ? { handle: claim.handle, code: claim.code, expiresMs: claim.expiresMs, attempts: claim.attempts } : null,
  });
});
