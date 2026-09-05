// GET /api/leaderboard — realisiertes Spieltoken-P&L je Adresse.
import { withErrors } from '../../../lib/api-helpers.ts';
import { readLeaderboard } from '../../../lib/reads.ts';

export const dynamic = 'force-dynamic';

export const GET = withErrors(async () => Response.json(await readLeaderboard()));
