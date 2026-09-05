// GET /api/vault — Vault-Zustand, eigene LP-Position (falls angemeldet), 7-Tage-APR.
import { withErrors } from '../../../lib/api-helpers.ts';
import { getViewer } from '../../../lib/auth.ts';
import { primaryViewerWallet } from '../../../features/account/wallets.ts';
import { readVault } from '../../../lib/reads.ts';

export const dynamic = 'force-dynamic';

export const GET = withErrors(async (request) => {
  const viewer = await getViewer(request);
  const wallet = viewer ? primaryViewerWallet(viewer.wallets) : null;
  return Response.json(await readVault(wallet?.address ?? null));
});
