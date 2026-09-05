// POST /api/tx/build — unsignierte Transaktion bauen (PLAN.md §6). Body/Antwort: lib/api-types.ts.
// Trades werden gegen den ON-CHAIN-Tick bepreist (nicht gegen den WS-Spiegel), damit ein verlorener
// Keeper-Tick keinen StaleTick auslöst. signer = 'session' für buy/sell mit Session-Key.
// Die Quote kommt aus demselben On-Chain-Stand: weicht sie von der Vorschau des Clients ab,
// bestätigt der Nutzer den neuen Preis, statt in der Simulation an min_out zu scheitern.
import { PublicKey } from '@solana/web3.js';
import { z } from 'zod';
import { feeBps, quoteBuy, quoteSell } from '@cbm/domain/pricing/cpmm';
import { CONFIG_PARAMS } from '@cbm/domain/program/constants';
import { fetchMarket } from '@cbm/domain/program/reader';
import { buildBuy, buildClaim, buildClaimLpFees, buildCreateSession, buildDepositLp, buildRevokeSession, buildSell, buildWithdrawLp, type Built } from '@cbm/domain/program/tx';
import { jsonError, parseBody, withErrors } from '../../../../lib/api-helpers.ts';
import { getViewer, ownsAddress } from '../../../../lib/auth.ts';
import type { TxBuildBody, TxBuildResponse } from '../../../../lib/api-types.ts';
import { buildContext } from '../../../../lib/program.ts';

export const dynamic = 'force-dynamic';

const e6 = z.string().regex(/^\d+$/);

const bodySchema = z.object({
  kind: z.enum(['buy', 'sell', 'claim', 'create_session', 'revoke_session', 'deposit_lp', 'withdraw_lp', 'claim_lp_fees']),
  address: z.string().min(32),
  battleId: z.string().optional(),
  side: z.enum(['A', 'B']).optional(),
  amountE6: e6.optional(),
  sharesE6: e6.optional(),
  minOutE6: e6.optional(),
  tickId: z.string().optional(),
  sessionPubkey: z.string().optional(),
  expiresTs: z.number().int().positive().optional(),
  maxSpendE6: e6.optional(),
}) satisfies z.ZodType<TxBuildBody>;

const need = <T>(v: T | undefined, what: string): T => {
  if (v === undefined) throw new Error(`${what} fehlt`);
  return v;
};

export const POST = withErrors(async (request) => {
  const viewer = await getViewer(request);
  if (!viewer) return jsonError(401, 'Not signed in');
  const body = await parseBody(request, bodySchema);
  if (!body.ok) return body.response;
  const b = body.data;
  if (!ownsAddress(viewer, b.address)) return jsonError(403, 'Address does not belong to the signed-in user');

  const ctx = buildContext();
  const owner = new PublicKey(b.address);
  const sessionKey = b.sessionPubkey ? new PublicKey(b.sessionPubkey) : null;
  let built: Built;
  let signer: TxBuildResponse['signer'] = 'owner';
  let quote: TxBuildResponse['quote'];

  try {
    switch (b.kind) {
      case 'buy':
      case 'sell': {
        const battleId = BigInt(need(b.battleId, 'battleId'));
        const sideName = need(b.side, 'side');
        const side = sideName === 'A' ? 1 : 2;
        const market = await fetchMarket(ctx.program, battleId);
        if (!market) return jsonError(404, 'Market does not exist on-chain');
        if (market.status !== 0) return jsonError(409, market.status === 1 ? 'Market paused' : 'Market is closed');
        const input = { owner, sessionKey, battleId, side: side as 1 | 2, tickId: market.tickId };
        const minOut = BigInt(b.minOutE6 ?? '0');
        // Dieselbe Rechnung wie das Programm, mit dessen Zahlen (Reserven, Handelsbuch, τ des letzten Ticks).
        const feeNow = feeBps(market.tauS, market.durationS, BigInt(CONFIG_PARAMS.feeBaseBps), BigInt(CONFIG_PARAMS.feeRampBps));
        const reserves = { rA: market.rA, rB: market.rB };
        const book = { sharesOutA: market.sharesOutA, sharesOutB: market.sharesOutB, collateralIn: market.collateralIn, housePaid: market.housePaid, costBasisTotal: market.costBasisTotal };
        if (b.kind === 'buy') {
          const amount = BigInt(need(b.amountE6, 'amountE6'));
          const q = quoteBuy(reserves, book, sideName, amount, feeNow, market.l, market.eMax);
          if (!q.ok) return jsonError(409, q.reason === 'trade_too_large' ? 'Too large for the pool' : 'House limit reached');
          quote = { outE6: q.out.toString(), feeE6: q.fee.toString() };
          built = await buildBuy(ctx, input, amount, minOut);
        } else {
          const shares = BigInt(need(b.sharesE6, 'sharesE6'));
          const q = quoteSell(reserves, book, sideName, shares, feeNow, market.eMax);
          if (!q.ok) return jsonError(409, 'House limit reached — this sale would push house exposure over the cap');
          quote = { outE6: q.payout.toString(), feeE6: q.fee.toString() };
          built = await buildSell(ctx, input, shares, minOut);
        }
        signer = sessionKey ? 'session' : 'owner';
        break;
      }
      case 'claim':
        built = await buildClaim(ctx, owner, BigInt(need(b.battleId, 'battleId')));
        break;
      case 'create_session':
        built = await buildCreateSession(ctx, owner, new PublicKey(need(b.sessionPubkey, 'sessionPubkey')), need(b.expiresTs, 'expiresTs'), BigInt(need(b.maxSpendE6, 'maxSpendE6')));
        break;
      case 'revoke_session':
        built = await buildRevokeSession(ctx, owner, new PublicKey(need(b.sessionPubkey, 'sessionPubkey')));
        break;
      case 'deposit_lp':
        built = await buildDepositLp(ctx, owner, BigInt(need(b.amountE6, 'amountE6')), BigInt(b.minOutE6 ?? '0'));
        break;
      case 'withdraw_lp':
        built = await buildWithdrawLp(ctx, owner, BigInt(need(b.sharesE6, 'sharesE6')), BigInt(b.minOutE6 ?? '0'));
        break;
      case 'claim_lp_fees':
        built = await buildClaimLpFees(ctx, owner);
        break;
    }
  } catch (err) {
    return jsonError(400, err instanceof Error ? err.message : 'Invalid request');
  }
  const res: TxBuildResponse = { ...built, signer, ...(quote ? { quote } : {}) };
  return Response.json(res);
});
