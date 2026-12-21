// Respaldo lógico portable (JSON) y restauración a una base VACÍA y migrada. Funciona igual en Postgres y PGlite.
// Uso: node src/tools/backup.mjs dump salida.json   ·   node src/tools/backup.mjs restore entrada.json   (la base destino debe estar vacía)
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createDb } from '../db.mjs';
import { migrate } from '../migrate.mjs';

// Orden respeta las claves foráneas.
export const TABLES = ['district', 'congregation', 'app_user', 'membership', 'agenda_item', 'publication', 'replacement_case', 'assignment', 'exception_alert', 'pastoral_commitment', 'audit_event'];
// Las sesiones y los flujos de ingreso NO se respaldan: restaurar nunca resucita sesiones.

export async function dumpDb(db) {
  const out = { format: 1, at: new Date().toISOString(), tables: {} };
  for (const t of TABLES) out.tables[t] = await db.query(`SELECT * FROM ${t} ORDER BY 1`);
  return out;
}
export async function restoreDb(db, dump) {
  if (dump.format !== 1) throw new Error('formato de respaldo desconocido');
  for (const t of TABLES) if ((await db.query(`SELECT 1 x FROM ${t} LIMIT 1`)).length) throw new Error(`la base destino no está vacía (${t}); restaura solo en una base nueva`);
  await db.tx(async (tx) => {
    for (const t of TABLES) {
      // El tipo de cada columna decide la serialización: jsonb -> JSON (objetos Y listas); text[] -> arreglo de Postgres.
      const types = Object.fromEntries((await tx.query("SELECT column_name c, data_type d FROM information_schema.columns WHERE table_schema='public' AND table_name=$1", [t])).map((r) => [r.c, r.d]));
      for (const row of dump.tables[t] || []) {
        const cols = Object.keys(row), vals = cols.map((c) => (row[c] !== null && ['jsonb', 'json'].includes(types[c]) ? JSON.stringify(row[c]) : row[c]));
        await tx.query(`INSERT INTO ${t}(${cols.join(',')}) OVERRIDING SYSTEM VALUE VALUES(${cols.map((_, i) => '$' + (i + 1)).join(',')})`, vals);
      }
      const hasId = (await tx.query("SELECT 1 x FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 AND column_name='id' AND is_identity='YES'", [t])).length;
      const seq = hasId ? (await tx.query("SELECT pg_get_serial_sequence($1,'id') s", [t]))[0]?.s : null;
      if (seq) await tx.query(`SELECT setval($1, GREATEST((SELECT COALESCE(MAX(id),0) FROM ${t}),1))`, [seq]);
    }
  });
  const counts = {}; for (const t of TABLES) counts[t] = (await db.query(`SELECT COUNT(*)::int n FROM ${t}`))[0].n;
  return counts;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, file] = process.argv.slice(2); const db = await createDb();
  if (cmd === 'dump' && file) { if (fs.existsSync(file)) { console.error('el archivo ya existe; no se sobrescribe un respaldo'); process.exit(1); } fs.writeFileSync(file, JSON.stringify(await dumpDb(db))); console.log('Respaldo escrito en', file); }
  else if (cmd === 'restore' && file) { await migrate(db); console.log('Restaurado:', await restoreDb(db, JSON.parse(fs.readFileSync(file, 'utf8')))); }
  else console.error('Uso: backup.mjs dump <archivo> | restore <archivo>');
  await db.close();
}
