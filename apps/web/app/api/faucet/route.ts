// POST /api/faucet — 1.000 tUSDC + 0,25 SOL, 3× pro 6 h pro Privy-Nutzer (PLAN.md §5).
// Login-Pflicht + Arcjet tokenBucket vorab; die DB-Historie (faucet_grants) ist die Wahrheit fürs Limit.
import { PublicKey } from '@solana/web3.js';
import { decideFaucet, grantFaucet, FAUCET_SOL, FAUCET_USDC_E6, FAUCET_WINDOW_MS } from '@cbm/domain/solana/faucet';
import { loadPayer } from '@cbm/domain/solana/payer';
import { deleteFaucetGrant, reserveFaucetGrant } from '@cbm/db/queries/web';
import { primaryViewerWallet } from '../../../features/account/wallets.ts';
import { faucetLimiter } from '../../../lib/arcjet.ts';
import { jsonError, withErrors } from '../../../lib/api-helpers.ts';
import type { FaucetResponse } from '../../../lib/api-types.ts';
import { getViewer } from '../../../lib/auth.ts';
import { usdcMint } from '../../../lib/program.ts';
import { getDevnetConnection } from '../../../lib/solana.ts';

export const dynamic = 'force-dynamic';

export const POST = withErrors(async (request) => {
  const viewer = await getViewer(request);
  if (!viewer) return jsonError(401, 'Not signed in');
  const wallet = primaryViewerWallet(viewer.wallets);
  if (!wallet) return jsonError(400, 'No Solana wallet on this account');
  const decision = await faucetLimiter.protect(request, { userId: viewer.userId, requested: 1 });
  if (decision.isDenied()) {
    return decision.reason.isRateLimit() ? jsonError(429, 'Faucet limit reached: 3 clicks per 6 hours') : jsonError(403, 'Request blocked');
  }
  const now = Date.now();
  // Der Grant wird unter Nutzer-Sperre reserviert, bevor gemintet wird: zwei parallele Klicks können das Limit nicht mehr umgehen
  const reserved = await reserveFaucetGrant(
    viewer.userId,
    { t: now, tusdc: FAUCET_USDC_E6, sol: BigInt(Math.round(FAUCET_SOL * 1e9)) },
    (times) => decideFaucet(times, now),
    now - FAUCET_WINDOW_MS,
  );
  if (!reserved.ok) return jsonError(429, `${reserved.reason}. Next click from ${new Date(reserved.retryAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`);

  let signature: string;
  try {
    signature = await grantFaucet(getDevnetConnection(), loadPayer(), usdcMint(), new PublicKey(wallet.address));
  } catch (e) {
    await deleteFaucetGrant(viewer.userId, now).catch(() => {});
    throw e;
  }
  const res: FaucetResponse & { signature: string } = { ok: true, grants: reserved.grants, signature };
  return Response.json(res);
});
