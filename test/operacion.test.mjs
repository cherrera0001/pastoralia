// Operación: importación en seco, restauración aislada de un respaldo y migraciones.
import test from 'node:test';
import assert from 'node:assert/strict';
import { boot, newDb } from './helpers.mjs';
import { createDb } from '../src/db.mjs';
import { migrate } from '../src/migrate.mjs';
import { dumpDb, restoreDb, TABLES } from '../src/tools/backup.mjs';
import { planImport, applyImport } from '../src/tools/import.mjs';

const env = await boot();
const { call, db, user } = env;
test.after(() => env.close());
const adm = await user('adm@t.test', { admin: true });
const pubU = await user('pub@t.test', { congs: [0], role: 'publicador' });

test('OP1 importación en seco no escribe; aplicada deja BORRADOR sin contactos publicados; no pisa existentes', async () => {
  const eld = '11111111-1111-4111-8111-111111111111', shf = '22222222-2222-4222-8222-222222222222';
  const items = [{ kind: 'elder', key: eld, c: 0, title: 'Anciano Importado', phone: '+56900000009', photo: 'data:x' },
    { kind: 'shift', key: shf, c: 0, date: '2026-12-21', end: '2026-12-27', who: 'Anciano Importado', ref: eld },
    { kind: 'event', c: 0, date: '2026-12-22', title: 'Evento importado' }, { kind: 'event', c: 0, date: '2026-13-45', title: 'fecha mala' }, { kind: 'event', c: 99, date: '2026-12-22', title: 'sin cong' }, { kind: 'talk', c: 0, date: '2026-12-22', deleted: true }];
  const before = (await db.query('SELECT COUNT(*)::int n FROM agenda_item'))[0].n;
  const plan = await planImport(db, items, 'valdivia-sur');
  assert.equal(plan.create.length, 3); assert.equal(plan.invalid.length, 3); assert.equal(plan.contactsHeldBack, 1);
  assert.equal((await db.query('SELECT COUNT(*)::int n FROM agenda_item'))[0].n, before, 'en seco: cero escrituras');
  assert.equal(await applyImport(db, plan), 3);
  assert.equal((await call('/api/data')).json.items.filter((i) => i.title === 'Evento importado').length, 0, 'importado = borrador, no público');
  const row = (await db.query('SELECT * FROM agenda_item WHERE id=$1', [eld]))[0]; assert.equal(row.publish_phone, false); assert.equal(row.phone_decided_by, null);
  assert.equal((await db.query('SELECT ref_item_id FROM agenda_item WHERE id=$1', [shf]))[0].ref_item_id, eld, 'el turno conserva su anciano');
  const again = await planImport(db, items, 'valdivia-sur'); assert.equal(again.create.length, 1, 'solo el que no tenía id; los existentes se omiten');
  await call('/api/publish', { congregation: 0, action: 'publish' }, pubU.cookie);
  const pub = (await call('/api/data')).json.items; assert.ok(pub.some((i) => i.title === 'Evento importado'));
  assert.equal(pub.find((i) => i.key === eld).phone, '', 'aun publicado el borrador, el contacto importado no sale');
});

test('OP2 respaldo y restauración en base aislada: mismas filas, misma vista pública, sin sesiones', async () => {
  await call('/api/data', { kind: 'event', c: 0, date: '2026-12-30', title: 'Para respaldo', who: 'Ana' }, adm.cookie);
  await call('/api/publish', { congregation: 0, action: 'publish' }, adm.cookie);
  const dump = await dumpDb(db);
  assert.ok(!('session' in dump.tables) && !('oidc_flow' in dump.tables), 'las sesiones no se respaldan');
  const fresh = await newDb();
  await assert.rejects(restoreDb(db, dump), /no está vacía/, 'jamás restaura sobre datos vivos');
  let counts; try { counts = await restoreDb(fresh, JSON.parse(JSON.stringify(dump))); } catch (e) { await fresh.close(); throw e; } // pasa por JSON como en un archivo real; no deja conexiones colgadas si falla
  for (const t of TABLES) assert.equal(counts[t], dump.tables[t].length, 'filas de ' + t);
  const proj = async (d) => JSON.stringify((await d.query("SELECT snapshot FROM publication p WHERE rev=(SELECT MAX(rev) FROM publication WHERE congregation_id=p.congregation_id) ORDER BY congregation_id"))); 
  assert.equal(await proj(fresh), await proj(db), 'la vista pública restaurada es idéntica');
  assert.equal((await fresh.query('SELECT COUNT(*)::int n FROM session'))[0].n, 0);
  // las secuencias quedaron por encima del máximo: se puede seguir escribiendo
  await fresh.query("INSERT INTO congregation(district_id,name,kind) VALUES((SELECT id FROM district LIMIT 1),'Nueva tras restaurar','church')");
  await fresh.close();
});

test('OP3 migraciones: idempotentes y el esquema impone las reglas clave', async () => {
  const d = await newDb({ migrated: false }); assert.deepEqual(await migrate(d), ['001_init.sql', '002_accesos.sql']); assert.deepEqual(await migrate(d), []);
  const idx = (await d.query("SELECT indexname FROM pg_indexes WHERE schemaname='public'")).map((r) => r.indexname);
  for (const i of ['one_confirmed', 'one_pending', 'one_open_case', 'app_user_email_lower']) assert.ok(idx.includes(i), 'índice ' + i);
  await d.close();
});

test('OP4 el dataset de demostración es sintético, queda publicado y cumple las restricciones', async () => {
  const { seedDemo } = await import('../src/tools/seed-demo.mjs');
  const d = await newDb(); const r = await seedDemo(d, 'demo');
  assert.equal(Object.keys(r.congregations).length, 4);
  const pub = await d.query("SELECT snapshot FROM publication WHERE rev=1"); assert.ok(pub.flatMap((p) => p.snapshot).length >= 8);
  assert.equal((await d.query("SELECT COUNT(*)::int n FROM agenda_item WHERE phone<>'' OR photo<>''"))[0].n, 0, 'sin teléfonos ni fotos');
  await d.close();
});
