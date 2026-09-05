// Listet Tabellen + Zeilenzahlen der Ziel-DB. `npx tsx apps/engine/scripts/db-check.ts`
import { sql } from 'drizzle-orm';
import { db, pool } from '@cbm/db/client';

const tables = await db.execute<{ table_name: string }>(sql`select table_name from information_schema.tables where table_schema = 'public' order by 1`);
for (const { table_name } of tables.rows) {
  const n = await db.execute<{ n: string }>(sql`select count(*)::text as n from ${sql.identifier(table_name)}`);
  console.log(table_name.padEnd(20), n.rows[0]?.n);
}
await pool.end();
