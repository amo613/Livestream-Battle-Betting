// Abgleich verwaister DB-Zeilen (13.09.2026): Märkte, die in der DB lange „open“ stehen, obwohl auf der Chain längst
// entschieden. Die Zeile ist ein Spiegel, und der Spiegel hatte bisher nur eine Quelle, den laufenden Prozess; alles, was
// der nicht kennt (Neustart mitten im Battle, Absturz im Send, RPC weg beim Spiegeln), blieb „open“. Hier wird die Chain
// selbst zur Quelle: die Transaktionen des Markt-Kontos laufen durch dieselbe Ingest-Funktion wie Claims. Sie ist
// idempotent (Trades, Events, Status doppelt einspielen ändert nichts) und schreibt nebenbei fehlende Claims nach.
export interface ReconcileDeps {
  /** DB-Zeilen mit Status open, seit `notUpdatedSinceMs` unverändert, höchstens `limit` */
  staleOpenRows: (notUpdatedSinceMs: number, limit: number) => Promise<{ battleId: string; pubkey: string }[]>;
  /** Signaturen des Markt-Kontos, älteste zuerst */
  signaturesOf: (pubkey: string) => Promise<string[]>;
  ingest: (signature: string) => Promise<unknown>;
  nowMs: () => number;
}

/** Battles dauern 5 min; eine Zeile, die 10 min ohne Tick ist, gehört keinem laufenden Prozess mehr. */
export const RECONCILE_GRACE_MS = 10 * 60_000;
export const RECONCILE_LIMIT = 20;

export const reconcileOpenRows = async (d: ReconcileDeps): Promise<{ rows: number; replayed: number; failed: { battleId: string; error: string }[] }> => {
  const rows = await d.staleOpenRows(d.nowMs() - RECONCILE_GRACE_MS, RECONCILE_LIMIT);
  let replayed = 0;
  const failed: { battleId: string; error: string }[] = [];
  for (const r of rows) {
    try {
      for (const sig of await d.signaturesOf(r.pubkey)) {
        await d.ingest(sig);
        replayed++;
      }
    } catch (e) {
      failed.push({ battleId: r.battleId, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return { rows: rows.length, replayed, failed };
};
