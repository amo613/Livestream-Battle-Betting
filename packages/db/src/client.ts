// Pool-Singleton (Muster aus Solana-Stock-Comparison): ein Pool pro Prozess, Drizzle darüber.
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { env } from '@cbm/domain/env';
import * as schema from './schema.ts';

export const pool = new Pool({ connectionString: env.DATABASE_URL, max: 5 });
// Ohne Handler beendet ein Fehler auf einer idle Verbindung (z. B. EADDRNOTAVAIL nach Netzwechsel)
// den ganzen Prozess. pg verwirft die Verbindung und baut beim nächsten Query eine neue auf.
pool.on('error', (err) => console.warn('[db] idle Verbindung verloren:', err.message));
export const db = drizzle(pool, { schema });
export type Db = typeof db;
