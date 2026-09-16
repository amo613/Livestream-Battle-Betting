// POST /api/tx/execute — signierte Transaktion senden + per Polling bestätigen. Danach schreibt der
// Sender die Programm-Events ins Read-Model (@cbm/db/ingest) und antwortet mit dem Chain-Bestand des
// Nutzers im berührten Markt, damit die Oberfläche nie aus eigenen Trades rechnen muss.
// Übernommen aus Solana-Stock-Comparison (Build-Server / Sign-Client / Send-Server).
import { PublicKey } from '@solana/web3.js';
import { z } from 'zod';
import { recordTradesFromChain } from '@cbm/db/ingest';
import { jsonError, parseBody, withErrors } from '../../../../lib/api-helpers.ts';
import type { TxExecuteResponse } from '../../../../lib/api-types.ts';
import { getViewer } from '../../../../lib/auth.ts';
import { readHoldingsForMarket } from '../../../../lib/positions.ts';
import { programFailureOf } from '../../../../lib/program-error.ts';
import { confirmByPolling, getDevnetConnection } from '../../../../lib/solana.ts';

export const dynamic = 'force-dynamic';

const bodySchema = z.object({
  signedTransaction: z.string().min(1),
  lastValidBlockHeight: z.number().int().positive(),
});

export const POST = withErrors(async (request) => {
  const viewer = await getViewer(request);
  if (!viewer) return jsonError(401, 'Not signed in');
  const body = await parseBody(request, bodySchema);
  if (!body.ok) return body.response;

  const connection = getDevnetConnection();
  const raw = Buffer.from(body.data.signedTransaction, 'base64');
  let signature: string;
  try {
    signature = await connection.sendRawTransaction(raw, { skipPreflight: false, maxRetries: 3 });
    await confirmByPolling(connection, signature, body.data.lastValidBlockHeight);
  } catch (err) {
    // Programmfehler (Simulation oder on-chain) als Code + IDL-Text; alles andere bleibt ein 500 über withErrors
    const failure = programFailureOf(err);
    if (!failure) throw err;
    return jsonError(409, failure.message, failure.code);
  }
  // Historie aus den Events der bestätigten Tx; Fehler hier ändern nichts an der Chain.
  const { touched, rows } = await recordTradesFromChain(connection, signature).catch((err) => {
    console.warn('[tx/execute] Trade nicht gespeichert:', err);
    return { touched: [] as string[], rows: [] as { kind: string; side: string; shares: bigint; collateral: bigint }[] };
  });
  const market = touched[0];
  const holdings = market
    ? await readHoldingsForMarket(new PublicKey(market), viewer.wallets.map((w) => w.address)).catch((err) => {
        console.warn('[tx/execute] Bestand nicht lesbar:', err);
        return undefined;
      })
    : undefined;
  const first = rows[0];
  const trade: TxExecuteResponse['trade'] = first ? { kind: first.kind as 'buy' | 'sell' | 'claim', side: first.side as 'A' | 'B', sharesE6: first.shares.toString(), collateralE6: first.collateral.toString() } : undefined;
  const res: TxExecuteResponse = { signature, ...(holdings ? { holdings } : {}), ...(trade ? { trade } : {}) };
  return Response.json(res);
});
