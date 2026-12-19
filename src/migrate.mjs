// Aplica db/migrations/*.sql en orden, una sola vez cada una (tabla schema_migration). Uso: npm run migrate
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDb } from './db.mjs';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'db', 'migrations');

export async function migrate(db) {
  await db.exec('CREATE TABLE IF NOT EXISTS schema_migration (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  const done = new Set((await db.query('SELECT name FROM schema_migration')).map((r) => r.name));
  const applied = [];
  for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith('.sql')).sort()) {
    if (done.has(f)) continue;
    await runFile(db, f);
    applied.push(f);
  }
  return applied;
}
async function runFile(db, f) {
  const sql = fs.readFileSync(path.join(DIR, f), 'utf8');
  if (db.kind === 'pglite') { await db.exec(sql); await db.query('INSERT INTO schema_migration(name) VALUES($1)', [f]); return; }
  await db.tx(async (t) => { await t.query(sql); await t.query('INSERT INTO schema_migration(name) VALUES($1)', [f]); });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const db = await createDb();
  console.log('Migraciones aplicadas:', (await migrate(db)).join(', ') || 'ninguna (al día)');
  await db.close();
}
