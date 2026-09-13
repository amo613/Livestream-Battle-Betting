// Einmaliger Umzug Neon → Railway Postgres (13.09.2026): kopiert alle Tabellen über zwei Pools, Zeilen als Upsert
// (ON CONFLICT DO UPDATE über den Primärschlüssel), damit ein zweiter Lauf nur das Delta nachzieht. Ticks und Events
// nur die letzten `--days` Tage (Default 7). Schema muss auf dem Ziel schon liegen (`DATABASE_URL=<neu> npx drizzle-kit migrate`).
//   SOURCE_URL=<neon> TARGET_URL=<railway> npx tsx scripts/copy-db.ts [--days 7] [--since <epoch-ms>]
// `--since` zieht nur das Delta seit dem ersten Lauf nach (updated_ms bzw. t ab diesem Zeitpunkt).
import pg from 'pg';

const args = process.argv.slice(2);
const days = Number(args[args.indexOf('--days') + 1] || 7);
const since = args.includes('--since') ? Number(args[args.indexOf('--since') + 1]) : null;
if (!process.env.SOURCE_URL || !process.env.TARGET_URL) throw new Error('SOURCE_URL und TARGET_URL setzen');
const src = new pg.Pool({ connectionString: process.env.SOURCE_URL, max: 2 });
const dst = new pg.Pool({ connectionString: process.env.TARGET_URL, max: 2 });

// Reihenfolge ohne FK-Zwang, aber Stammdaten zuerst; serial-Tabellen behalten ihre IDs (Sequenz danach nachziehen)
// `stamp`: Spalte, über die ein Delta-Lauf (--since) filtert
const TABLES: { name: string; where?: string; stamp?: string }[] = [
  { name: 'creators', stamp: 'updated_ms' },
  { name: 'creator_claims' },
  { name: 'battles' }, // kein Änderungsstempel, im Delta-Lauf komplett (75k Zeilen, ~20 s)
  { name: 'markets', stamp: 'updated_ms' },
  { name: 'trades', stamp: 't' },
  { name: 'faucet_grants' },
  { name: 'vault_snapshots', stamp: 't' },
  { name: 'ticks', where: 't >= $1' },
  { name: 'events', where: 't >= $1' },
];
const BATCH = 5_000;
const cutoffMs = since ?? Date.now() - days * 86_400_000;

const pkOf = async (table: string): Promise<string[]> => {
  const r = await dst.query(
    `select a.attname from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
     where i.indrelid = $1::regclass and i.indisprimary order by array_position(i.indkey, a.attnum)`,
    [table],
  );
  return r.rows.map((x) => x.attname as string);
};

const copyTable = async (t: { name: string; where?: string; stamp?: string }) => {
  if (since && t.stamp) t = { ...t, where: `${t.stamp} >= $1` };
  const cols = (await dst.query(`select column_name from information_schema.columns where table_schema = 'public' and table_name = $1 order by ordinal_position`, [t.name])).rows.map((x) => x.column_name as string);
  const pk = await pkOf(t.name);
  const batch = Math.min(BATCH, Math.floor(60_000 / cols.length)); // pg erlaubt höchstens 65.535 Parameter je Query
  const q = (c: string) => `"${c}"`;
  const update = cols.filter((c) => !pk.includes(c)).map((c) => `${q(c)} = excluded.${q(c)}`).join(', ');
  const conflict = update ? `on conflict (${pk.map(q).join(', ')}) do update set ${update}` : `on conflict do nothing`;
  const params = t.where ? [cutoffMs] : [];
  const total = Number((await src.query(`select count(*) n from ${q(t.name)}${t.where ? ` where ${t.where}` : ''}`, params)).rows[0].n);
  let done = 0;
  const started = Date.now();
  // Keyset-Paginierung über den Primärschlüssel (Offset wäre bei Millionen Ticks quadratisch)
  let last: unknown[] | null = null;
  for (;;) {
    const p: unknown[] = [...params, ...(last ?? [])];
    const after: string = last ? ` and (${pk.map(q).join(', ')}) > (${last.map((_, i) => `$${params.length + i + 1}`).join(', ')})` : '';
    const rows: Record<string, unknown>[] = (await src.query(`select ${cols.map(q).join(', ')} from ${q(t.name)} where ${t.where ?? 'true'}${after} order by ${pk.map(q).join(', ')} limit ${batch}`, p)).rows;
    if (!rows.length) break;
    const values: unknown[] = [];
    const tuples = rows.map((r, i) => `(${cols.map((c, j) => { values.push(r[c]); return `$${i * cols.length + j + 1}`; }).join(', ')})`);
    await dst.query(`insert into ${q(t.name)} (${cols.map(q).join(', ')}) values ${tuples.join(', ')} ${conflict}`, values);
    done += rows.length;
    last = pk.map((c) => rows[rows.length - 1][c]);
    if (done % 50_000 < batch) console.log(`  ${t.name} ${done}/${total}`);
  }
  const check = Number((await dst.query(`select count(*) n from ${q(t.name)}`)).rows[0].n);
  console.log(`${t.name.padEnd(16)} quelle ${String(total).padStart(8)}  kopiert ${String(done).padStart(8)}  ziel ${String(check).padStart(8)}  ${Date.now() - started} ms`);
  // serial-Sequenzen nachziehen, sonst kollidiert der nächste Insert mit kopierten IDs
  if (cols.includes('id')) await dst.query(`select setval(pg_get_serial_sequence($1, 'id'), coalesce((select max(id) from ${q(t.name)}), 0) + 1, false)`, [t.name]);
};

console.log(`Kopiere nach Railway, Ticks und Events ab ${new Date(cutoffMs).toISOString()}`);
for (const t of TABLES) await copyTable(t);
await src.end();
await dst.end();
