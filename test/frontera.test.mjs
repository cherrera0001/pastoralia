// Frontera pública, publicación, historial por distrito e identidad (MFA real).
import test from 'node:test';
import assert from 'node:assert/strict';
import { boot } from './helpers.mjs';

const env = await boot();
const { call, db, user } = env;
test.after(() => env.close());
const pubItems = async (d = '') => (await call('/api/data' + d)).json.items;

const adminA = await user('admin-a@t.test', { admin: 1 });
const adminB = await user('admin-b@t.test', { admin: 1, district: 'osorno-norte' });
const coordA = await user('coord-a@t.test', { congs: [0] });
const pubA = await user('pub-a@t.test', { congs: [0], role: 'publicador' });

test('P1 borrador: no se ve en lectura, API v1, ICS ni PDF hasta publicar', async () => {
  const r = await call('/api/data', { kind: 'event', c: 0, date: '2026-12-22', time: '10:00', title: 'BORRADOR-SECRETO', who: 'X' }, coordA.cookie);
  assert.equal(r.status, 200);
  assert.ok(!(await pubItems()).some((i) => i.title === 'BORRADOR-SECRETO'), '/api/data');
  assert.ok(!(await call('/api/v1/agenda?desde=2026-12-01&hasta=2026-12-31')).text.includes('BORRADOR-SECRETO'), 'API v1');
  assert.ok(!(await call('/calendario.ics')).text.includes('BORRADOR-SECRETO'), 'ICS');
  assert.ok(!(await call('/informativo.pdf?semana=2026-12-21')).text.includes('BORRADOR-SECRETO'), 'PDF');
});

test('P2 publicar exige permiso: coordinador no publica; publicador de otra congregación tampoco', async () => {
  assert.equal((await call('/api/publish', { congregation: 0, action: 'publish' }, coordA.cookie)).status, 403);
  const otro = await user('pub-b@t.test', { congs: [1], role: 'publicador' });
  assert.equal((await call('/api/publish', { congregation: 0, action: 'publish' }, otro.cookie)).status, 403);
  assert.equal((await call('/api/publish', { congregation: 0, action: 'publish' })).status, 401);
  const ok = await call('/api/publish', { congregation: 0, action: 'publish' }, pubA.cookie);
  assert.equal(ok.status, 200); assert.ok(ok.json.rev >= 1);
  assert.ok((await pubItems()).some((i) => i.title === 'BORRADOR-SECRETO'), 'ya publicado');
});

test('P3 editar un publicado no cambia la revisión pública vigente hasta publicar de nuevo', async () => {
  const it = (await call('/api/draft', null, coordA.cookie)).json.items.find((i) => i.title === 'BORRADOR-SECRETO');
  assert.equal((await call('/api/data', { ...it, title: 'TITULO-NUEVO' }, coordA.cookie)).status, 200);
  assert.ok((await pubItems()).some((i) => i.title === 'BORRADOR-SECRETO') && !(await pubItems()).some((i) => i.title === 'TITULO-NUEVO'));
  assert.ok(!(await call('/calendario.ics')).text.includes('TITULO-NUEVO'));
  const draft = (await call('/api/draft', null, coordA.cookie)).json;
  assert.ok(draft.pending[0] >= 1, 'el borrador informa cambios pendientes');
  assert.equal((await call('/api/draft')).status, 401, 'borrador no es público');
  await call('/api/publish', { congregation: 0, action: 'publish' }, pubA.cookie);
  assert.ok((await pubItems()).some((i) => i.title === 'TITULO-NUEVO'));
});

test('P4 revertir y retirar siguen el mismo contrato (permiso, revisión, auditoría)', async () => {
  const before = (await call('/api/publish/revisions?congregation=0', null, pubA.cookie)).json.revisions;
  assert.ok(before.length >= 2);
  assert.equal((await call('/api/publish', { congregation: 0, action: 'revert', rev: before[before.length - 2].rev }, coordA.cookie)).status, 403);
  const rv = await call('/api/publish', { congregation: 0, action: 'revert', rev: before[before.length - 2].rev }, pubA.cookie);
  assert.equal(rv.status, 200);
  assert.ok((await pubItems()).some((i) => i.title === 'BORRADOR-SECRETO') && !(await pubItems()).some((i) => i.title === 'TITULO-NUEVO'), 'volvió a la revisión anterior');
  const after = (await call('/api/publish/revisions?congregation=0', null, pubA.cookie)).json.revisions;
  assert.equal(after.length, before.length + 1, 'revertir agrega revisión; no borra historia');
  assert.equal((await call('/api/publish', { congregation: 0, action: 'withdraw' }, coordA.cookie)).status, 403);
  assert.equal((await call('/api/publish', { congregation: 0, action: 'withdraw' }, pubA.cookie)).status, 200);
  assert.ok(!(await pubItems()).some((i) => i.c === 0 && i.kind === 'event'), 'retirado');
  const h = (await call('/api/admin', null, adminA.cookie)).json.history.map((x) => x.action);
  for (const a of ['Publicó', 'Revirtió', 'Retiró']) assert.ok(h.includes(a), 'auditoría: ' + a);
});

test('P5 contacto: no se publica sin decisión explícita (alta, edición e importación)', async () => {
  const a = await call('/api/data', { kind: 'elder', c: 0, who: 'Anciano Ficticio', phone: '+56900000001', photo: 'data:image/jpeg;base64,AAA' }, adminA.cookie);
  await call('/api/publish', { congregation: 0, action: 'publish' }, pubA.cookie);
  let e = (await pubItems()).find((i) => i.kind === 'elder');
  assert.equal(e.phone, '', 'sin decisión: teléfono no sale'); assert.equal(e.photo, '', 'sin decisión: foto no sale');
  const cur = (await call('/api/draft', null, adminA.cookie)).json.items.find((i) => i.key === a.json.key);
  await call('/api/data', { ...cur, publishPhone: true }, adminA.cookie);
  await call('/api/publish', { congregation: 0, action: 'publish' }, pubA.cookie);
  e = (await pubItems()).find((i) => i.kind === 'elder');
  assert.equal(e.phone, '+56900000001'); assert.equal(e.photo, '', 'la foto sigue sin decisión');
  // fila importada con banderas "viejas" permisivas y sin decisión registrada
  await db.query("INSERT INTO agenda_item(congregation_id,kind,who,phone,publish_phone,publish_photo) VALUES(0,'elder','Importado','+56900000002',true,true)");
  await call('/api/publish', { congregation: 0, action: 'publish' }, pubA.cookie);
  assert.equal((await pubItems()).find((i) => i.who === 'Importado').phone, '', 'bandera 1 sin decisión registrada no publica');
});

test('P6 historial: la administración de B no ve eventos de A (y viceversa)', async () => {
  await call('/api/data', { kind: 'event', c: 10, date: '2026-12-23', title: 'Evento solo B' }, adminB.cookie);
  const hB = (await call('/api/admin', null, adminB.cookie)).json.history;
  const hA = (await call('/api/admin', null, adminA.cookie)).json.history;
  assert.ok(hB.length > 0 && hA.length > 0);
  assert.ok(!hB.some((x) => /BORRADOR-SECRETO|TITULO-NUEVO|admin-a|coord-a|pub-a/.test(x.label + x.actor)), 'B no ve historial de A');
  assert.ok(!hA.some((x) => /Evento solo B|admin-b/.test(x.label + x.actor)), 'A no ve historial de B');
  const trashB = (await call('/api/admin', null, adminB.cookie)).json;
  assert.ok(!trashB.users.some((u) => u.email.endsWith('-a@t.test')), 'usuarios de A no aparecen en B');
});

test('P7 distritos: lectura pública y publicación aisladas; coordinador de A no toca B', async () => {
  await call('/api/data', { kind: 'event', c: 10, date: '2026-12-23', title: 'Otro B' }, adminB.cookie);
  assert.equal((await call('/api/data', { kind: 'event', c: 10, date: '2026-12-23', title: 'intruso' }, coordA.cookie)).status, 403);
  assert.equal((await call('/api/publish', { congregation: 10, action: 'publish' }, pubA.cookie)).status, 403);
  assert.equal((await call('/api/publish', { congregation: 0, action: 'publish' }, adminB.cookie)).status, 403);
  assert.equal((await call('/api/publish', { congregation: 10, action: 'publish' }, adminB.cookie)).status, 200);
  assert.ok((await pubItems('?distrito=osorno-norte')).some((i) => i.title === 'Otro B'));
  assert.ok(!(await pubItems()).some((i) => i.title === 'Otro B'));
});

