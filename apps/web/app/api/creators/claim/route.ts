// GET /api/creators/claim: verifizierte Profile des eingeloggten Nutzers mit Guthaben (Chain) und der laufende
// Verifikationsversuch (PLAN §14). Datenquelle für das Creator-Panel auf /account.
import { creatorClaimOf } from '@cbm/db/queries/web';
import { jsonError, withErrors } from '../../../../lib/api-helpers.ts';
import type { ClaimStatusResponse } from '../../../../lib/api-types.ts';
import { getViewer } from '../../../../lib/auth.ts';
import { readOwnedCreators } from '../../../../lib/creators.ts';

export const dynamic = 'force-dynamic';

export const GET = withErrors(async (request) => {
  const viewer = await getViewer(request);
  if (!viewer) return jsonError(401, 'Not signed in');
  const [owned, claim] = await Promise.all([readOwnedCreators(viewer.userId), creatorClaimOf(viewer.userId)]);
  const res: ClaimStatusResponse = {
    owned,
    pending: claim && claim.expiresMs > Date.now() ? { handle: claim.handle, code: claim.code, expiresMs: claim.expiresMs, attempts: claim.attempts } : null,
  };
  return Response.json(res);
});
