// GET /api/creators/lookup?handle=… — exakter Handle; unbekannte werden bei TikTok nachgeschlagen und angelegt.
import { jsonError, withErrors } from '../../../../lib/api-helpers.ts';
import { findCreator } from '../../../../lib/creators.ts';

export const dynamic = 'force-dynamic';

export const GET = withErrors(async (request) => {
  const handle = new URL(request.url).searchParams.get('handle') ?? '';
  const c = await findCreator(handle);
  return c ? Response.json({ displayId: c.displayId }) : jsonError(404, 'No TikTok creator with this handle');
});
