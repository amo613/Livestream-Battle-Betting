// GET /api/creators/search?q=… — Teilstring über bekannte Creator (Handle, Anzeigename), höchstens 8 Treffer.
import { withErrors } from '../../../../lib/api-helpers.ts';
import { searchCreatorSummaries } from '../../../../lib/creators.ts';

export const dynamic = 'force-dynamic';

export const GET = withErrors(async (request) => {
  const q = new URL(request.url).searchParams.get('q') ?? '';
  return Response.json({ creators: await searchCreatorSummaries(q.slice(0, 40)) });
});
