// GET /api/leaderboard — realisiertes Spieltoken-P&L je Adresse.
import { withErrors } from '../../../lib/api-helpers.ts';
import { readLeaderboard } from '../../../lib/reads.ts';

export const dynamic = 'force-dynamic';

export const GET = withErrors(async (request) => {
  const period = new URL(request.url).searchParams.get('period') === 'week' ? 'week' : 'all';
  return Response.json(await readLeaderboard(period));
});
