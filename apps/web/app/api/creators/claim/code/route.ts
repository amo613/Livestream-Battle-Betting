// POST /api/creators/claim/code { handle }: Verifikations-Code ausstellen (PLAN §14). Privy-Login Pflicht; kein Versuch
// wird gezählt, aber der Aufruf läuft durch denselben Arcjet-Bucket wie die Prüfung (5 je 30 min je Nutzer).
import { z } from 'zod';
import { jsonError, parseBody, withErrors } from '../../../../../lib/api-helpers.ts';
import { claimLimiter } from '../../../../../lib/arcjet.ts';
import { getViewer } from '../../../../../lib/auth.ts';
import { startClaim } from '../../../../../lib/creator-claim.ts';
import { claimDeps } from '../../../../../lib/creator-claim-deps.ts';
import type { ClaimCodeResponse } from '../../../../../lib/api-types.ts';

export const dynamic = 'force-dynamic';

export const POST = withErrors(async (request) => {
  const viewer = await getViewer(request);
  if (!viewer) return jsonError(401, 'Not signed in');
  const body = await parseBody(request, z.object({ handle: z.string().min(2).max(30) }));
  if (!body.ok) return body.response;
  const decision = await claimLimiter.protect(request, { userId: viewer.userId, requested: 1 });
  if (decision.isDenied()) return decision.reason.isRateLimit() ? jsonError(429, 'Too many verification requests. Wait 30 minutes') : jsonError(403, 'Request blocked');
  const r = await startClaim(viewer.userId, body.data.handle, Date.now(), claimDeps);
  if (!r.ok) return jsonError(r.status, r.error);
  const res: ClaimCodeResponse = { code: r.code, handle: r.handle, creatorUserId: r.creatorUserId, expiresMs: r.expiresMs };
  return Response.json(res);
});
