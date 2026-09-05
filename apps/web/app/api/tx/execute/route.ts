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
  const signature = await connection.sendRawTransaction(raw, { skipPreflight: false, maxRetries: 3 });
  await confirmByPolling(connection, signature, body.data.lastValidBlockHeight);
  // Historie aus den Events der bestätigten Tx; Fehler hier ändern nichts an der Chain.
  const { touched } = await recordTradesFromChain(connection, signature).catch((err) => {
    console.warn('[tx/execute] Trade nicht gespeichert:', err);
    return { touched: [] as string[] };
  });
  const market = touched[0];
  const holdings = market
    ? await readHoldingsForMarket(new PublicKey(market), viewer.wallets.map((w) => w.address)).catch((err) => {
        console.warn('[tx/execute] Bestand nicht lesbar:', err);
        return undefined;
      })
    : undefined;
  const res: TxExecuteResponse = { signature, ...(holdings ? { holdings } : {}) };
  return Response.json(res);
});
