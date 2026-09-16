// POST /api/tx/build: unsignierte Transaktion bauen (PLAN.md §6). Body/Antwort: lib/api-types.ts.
// Trades (PLAN.md §13): signierter Tick von der Engine plus Chain-Stand des Markts; die Quote rechnet genau wie das
// Programm (Tick anwenden, falls neuer, dann Trade). Weicht sie von der Vorschau des Clients ab, bestätigt der
// Nutzer den neuen Preis, statt in der Simulation an min_out zu scheitern. signer = 'session' für buy/sell mit Session-Key.
import { PublicKey } from '@solana/web3.js';
import { z } from 'zod';
import { feeBps, quoteBuy, quoteSell } from '@cbm/domain/pricing/cpmm';
import { CONFIG_PARAMS } from '@cbm/domain/program/constants';
import { projectTick } from '@cbm/domain/program/projection';
import { fetchMarket } from '@cbm/domain/program/reader';
import { buildBuyWithTick, buildClaim, buildClaimCreator, buildClaimLpFees, buildCreateSession, buildDepositLp, buildRevokeSession, buildSellWithTick, buildWithdrawLp, type Built } from '@cbm/domain/program/tx';
import { creatorById } from '@cbm/db/queries/web';
import { fetchSignedTick } from '../../../../lib/engine.ts';
import { jsonError, parseBody, withErrors } from '../../../../lib/api-helpers.ts';
import { getViewer, ownsAddress } from '../../../../lib/auth.ts';
import type { TxBuildBody, TxBuildResponse } from '../../../../lib/api-types.ts';
import { buildContext } from '../../../../lib/program.ts';

export const dynamic = 'force-dynamic';

const e6 = z.string().regex(/^\d+$/);

const bodySchema = z.object({
  kind: z.enum(['buy', 'sell', 'claim', 'create_session', 'revoke_session', 'deposit_lp', 'withdraw_lp', 'claim_lp_fees', 'claim_creator']),
  address: z.string().min(32),
  battleId: z.string().optional(),
  side: z.enum(['A', 'B']).optional(),
  amountE6: e6.optional(),
  sharesE6: e6.optional(),
  minOutE6: e6.optional(),
  sessionPubkey: z.string().optional(),
  expiresTs: z.number().int().positive().optional(),
  maxSpendE6: e6.optional(),
  creatorId: z.string().regex(/^\d+$/).optional(),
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
        const [market, signed] = await Promise.all([fetchMarket(ctx.program, battleId), fetchSignedTick(battleId)]);
        if (!market) return jsonError(404, 'Market does not exist on-chain');
        if (market.status !== 0 || market.halted) return market.status === 1 || market.halted ? jsonError(409, 'Market paused', 'MarketPaused') : jsonError(409, 'Market is closed', 'MarketClosed');
        if (!signed.ok) {
          if (signed.reason === 'unavailable') return jsonError(503, 'Price feed unavailable right now. Try again in a moment.');
          return signed.reason === 'unknown_market' ? jsonError(409, 'Market is closed', 'MarketClosed') : jsonError(409, 'Market paused', 'MarketPaused');
        }
        const input = { owner, sessionKey, battleId, side: side as 1 | 2 };
        const minOut = BigInt(b.minOutE6 ?? '0');
        // Dieselbe Rechnung wie das Programm: Chain-Stand, signierten Tick anwenden (falls neuer), dann Trade mit der Gebühr aus τ.
        const p = projectTick(market, signed.signed.tick);
        const feeNow = feeBps(p.tauS, market.durationS, BigInt(CONFIG_PARAMS.feeBaseBps), BigInt(CONFIG_PARAMS.feeRampBps));
        const book = { sharesOutA: market.sharesOutA, sharesOutB: market.sharesOutB, collateralIn: market.collateralIn, housePaid: market.housePaid, costBasisTotal: market.costBasisTotal };
        if (b.kind === 'buy') {
          const amount = BigInt(need(b.amountE6, 'amountE6'));
          const q = quoteBuy(p.reserves, book, sideName, amount, feeNow, p.l, market.eMax);
          if (!q.ok) return jsonError(409, q.reason === 'trade_too_large' ? 'Too large for the pool' : 'House limit reached');
          quote = { outE6: q.out.toString(), feeE6: q.fee.toString() };
          built = await buildBuyWithTick(ctx, input, amount, minOut, signed.signed);
        } else {
          const shares = BigInt(need(b.sharesE6, 'sharesE6'));
          const q = quoteSell(p.reserves, book, sideName, shares, feeNow, market.eMax);
          if (!q.ok) return jsonError(409, 'House limit reached: this sale would push house exposure over the cap');
          quote = { outE6: q.payout.toString(), feeE6: q.fee.toString() };
          built = await buildSellWithTick(ctx, input, shares, minOut, signed.signed);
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
      case 'claim_creator': {
        // Creator-Guthaben (PLAN §14): nur die eingetragene Besitzer-Wallet; das Programm prüft es noch einmal
        const creatorId = need(b.creatorId, 'creatorId');
        const [c] = await creatorById(creatorId);
        if (!c?.ownerWallet) return jsonError(409, 'This creator profile is not verified yet');
        if (c.ownerWallet !== b.address) return jsonError(403, 'Only the verified owner wallet can claim creator earnings');
        built = await buildClaimCreator(ctx, owner, BigInt(creatorId));
        break;
      }
    }
  } catch (err) {
    return jsonError(400, err instanceof Error ? err.message : 'Invalid request');
  }
  const res: TxBuildResponse = { ...built, signer, ...(quote ? { quote } : {}) };
  return Response.json(res);
});
