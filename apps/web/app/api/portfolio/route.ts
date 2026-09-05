// GET /api/portfolio — Positionen, Historie, realisiertes P&L des angemeldeten Nutzers.
import { jsonError, withErrors } from '../../../lib/api-helpers.ts';
import { getViewer } from '../../../lib/auth.ts';
import { readPortfolio } from '../../../lib/reads.ts';

export const dynamic = 'force-dynamic';

export const GET = withErrors(async (request) => {
  const viewer = await getViewer(request);
  if (!viewer) return jsonError(401, 'Nicht angemeldet');
  return Response.json(await readPortfolio(viewer.userId, viewer.wallets.map((w) => w.address)));
});
