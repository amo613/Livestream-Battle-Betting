// Devnet-Verbindung fürs Web (Server-Routen): Transaktionen bauen, senden, Positionen lesen.
// Läuft über den dritten RPC-Key (SOLANA_DEVNET_RPC_URL_3), damit Nutzer-Transaktionen nie
// mit den Keeper-Ticks um ein Limit konkurrieren. Bestätigung per Polling, nie per
// signatureSubscribe (Lehre aus Solana-Stock-Comparison: manche RPCs können kein WebSocket).
import { Connection } from '@solana/web3.js';
import { solanaDevnetTxRpcUrl } from '@cbm/domain/env';

export { confirmByPolling } from '@cbm/domain/solana/confirm';

let _conn: Connection | undefined;
export const getDevnetConnection = () => (_conn ??= new Connection(solanaDevnetTxRpcUrl(), { commitment: 'confirmed' }));
