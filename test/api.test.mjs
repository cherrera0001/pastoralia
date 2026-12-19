// Suite base sobre PostgreSQL: lectura pública, permisos, concurrencia, agenda privada, canales y administración multi-distrito.
import test from 'node:test';
import assert from 'node:assert/strict';
import { boot } from './helpers.mjs';

const env = await boot();
const { call, db, user, base } = env;
test.after(() => env.close());
const publish = (c, who) => call('/api/publish', { congregation: c, action: 'publish' }, who.cookie);

const adm = await user('adm@t.test', { admin: true });
const ea = await user('ea@t.test', { congs: [0] });
const eb = await user('eb@t.test', { congs: [1] });

test('lectura pública: solo lo publicado, sin campos privados ni borrados', async () => {
  await call('/api/data', { kind: 'elder', c: 0, who: 'E1', phone: '+56911111111', photo: 'data:x', publishPhone: false, publishPhoto: true }, adm.cookie);
  const ev = await call('/api/data', { kind: 'event', c: 0, date: '2026-12-21', title: 'X' }, adm.cookie);
  await publish(0, adm);
  await call('/api/data', { key: ev.json.key, ver: 1, remove: true }, adm.cookie);
  let pub = (await call('/api/data')).json; assert.equal(pub.me, null);
  assert.ok(pub.items.some((i) => i.title === 'X'), 'el borrado aún no se publicó');
  await publish(0, adm);
  pub = (await call('/api/data')).json; assert.ok(!pub.items.some((i) => i.title === 'X'));
  const el = pub.items.find((i) => i.kind === 'elder'); assert.equal(el.phone, '', 'teléfono con publishPhone=false no sale'); assert.equal(el.photo, 'data:x', 'foto con decisión explícita (publishPhoto=true) sí sale');
});

test('permisos: anónimo 401, editor de A no edita B, solo admin administra', async () => {
  assert.equal((await call('/api/data', { kind: 'event', c: 0, date: '2026-12-21', title: 'n' })).status, 401);
  const ok = await call('/api/data', { kind: 'event', c: 0, date: '2026-12-22', title: 'mío' }, ea.cookie); assert.equal(ok.status, 200);
  assert.equal((await call('/api/data', { kind: 'event', c: 1, date: '2026-12-22', title: 'ajeno' }, ea.cookie)).status, 403);
  assert.equal((await call('/api/data', { key: ok.json.key, ver: 1, kind: 'event', c: 1, date: '2026-12-22', title: 'robo' }, eb.cookie)).status, 403);
  assert.equal((await call('/api/admin', null, ea.cookie)).status, 403);
});

test('concurrencia y validación: versión vieja 409; fecha/hora inválidas 400; restricciones de la base', async () => {
  const c = await call('/api/data', { kind: 'event', c: 0, date: '2026-12-23', title: 'v' }, ea.cookie);
  assert.equal((await call('/api/data', { key: c.json.key, ver: 1, kind: 'event', c: 0, date: '2026-12-23', title: 'v2' }, ea.cookie)).status, 200);
  assert.equal((await call('/api/data', { key: c.json.key, ver: 1, kind: 'event', c: 0, date: '2026-12-23', title: 'v3' }, ea.cookie)).status, 409);
  assert.equal((await call('/api/data', { kind: 'event', c: 0, date: '2026-02-30', title: 'x' }, ea.cookie)).status, 400);
  assert.equal((await call('/api/data', { kind: 'event', c: 0, date: '2026-13-45', title: 'x' }, ea.cookie)).status, 400, 'mes 13 no explota (antes: 500)');
  assert.equal((await call('/api/data', { kind: 'event', c: 0, date: '2026-12-23', time: '25:00', title: 'x' }, ea.cookie)).status, 400);
  await assert.rejects(db.query("INSERT INTO agenda_item(congregation_id,kind,date,end_date) VALUES(0,'event','2026-12-10','2026-12-01')"), /check/i, 'la base rechaza término anterior al inicio');
  await assert.rejects(db.query("INSERT INTO agenda_item(congregation_id,kind) VALUES(0,'event')"), /check/i, 'la base exige fecha');
});

test('agenda pastoral privada: otro usuario no la ve; cruces se señalan', async () => {
  await call('/api/pastoral', { category: 'Estudio bíblico', title: 'P1', date: '2026-12-24', time: '10:00', finish: '11:00' }, ea.cookie);
  const r = await call('/api/pastoral', { category: 'Estudio bíblico', title: 'P2', date: '2026-12-24', time: '10:30', finish: '11:30' }, ea.cookie);
  assert.deepEqual(r.json.clash, ['P1']);
  assert.equal((await call('/api/pastoral', null, eb.cookie)).json.length, 0);
  assert.equal((await call('/api/pastoral')).status, 403);
});

test('canales: PDF con contenido correcto, ICS y API v1 con la misma revisión; recepción sin teléfonos', async () => {
  await call('/api/data', { kind: 'event', c: 0, date: '2026-12-29', time: '10:00', title: 'Visible en PDF', who: 'Ana' }, adm.cookie);
  await call('/api/data', { kind: 'reception', c: 0, date: '2026-12-26', team: [{ role: 'Diácono', name: 'D1', phone: '+56900000000' }] }, adm.cookie);
  await publish(0, adm);
  const rev = (await call('/api/data')).json.rev;
  const pdf = await fetch(base + '/informativo.pdf?semana=2026-12-28&iglesia=0'); const ptxt = await pdf.text();
  assert.equal(pdf.status, 200); assert.equal(ptxt.slice(0, 5), '%PDF-'); assert.ok(ptxt.includes('Visible en PDF') && ptxt.includes('revision ' + rev));
  const ics = await (await fetch(base + '/calendario.ics?iglesia=0')).text(); assert.match(ics, /TZID=America\/Santiago/); assert.ok(ics.includes('X-PASTORALIA-REV:' + rev));
  const v1 = await (await fetch(base + '/api/v1/agenda?desde=2026-12-01&hasta=2026-12-31&iglesia=0')).json(); assert.equal(v1.revision, rev); assert.ok(!JSON.stringify(v1).includes('phone'));
  assert.equal((await fetch(base + '/api/v1/agenda?desde=basura')).status, 400); assert.equal((await fetch(base + '/informativo.pdf?semana=basura')).status, 400);
  const rc = (await call('/api/data')).json.items.find((i) => i.kind === 'reception'); assert.equal(rc.team[0].name, 'D1'); assert.ok(!('phone' in rc.team[0]));
});

test('administración multi-distrito: congregaciones, usuarios con varias congregaciones, archivar retira y bloquea', async () => {
  const sup = await user('root@t.test', { sup: true });
  assert.equal((await call('/api/admin', { action: 'district', slug: 'nuevo-dist', name: 'Nuevo' }, sup.cookie)).status, 200);
  assert.equal((await call('/api/admin', { action: 'district', slug: 'nuevo-dist', name: 'Nuevo' }, sup.cookie)).status, 409);
  const adB = await user('adb@t.test', { admin: true, district: 'osorno-norte' });
  assert.equal((await call('/api/admin', { action: 'district', slug: 'x-dist', name: 'x' }, adB.cookie)).status, 403);
  assert.equal((await call('/api/admin', { action: 'access', op: 'invite', email: 'n@t.test', name: 'n', congregations: [0], role: 'coordinador' }, adB.cookie)).status, 400, 'no asigna congregaciones de otro distrito');
  assert.equal((await call('/api/admin', { action: 'access', op: 'invite', email: 'multi@t.test', name: 'M', congregations: [0, 1], role: 'coordinador' }, adm.cookie)).status, 200);
  assert.equal((await call('/api/admin', { action: 'access', op: 'invite', email: 'MULTI@t.test', name: 'M', congregations: [0], role: 'coordinador' }, adm.cookie)).status, 409, 'correo único sin distinguir mayúsculas');
  const m = { cookie: (await env.signIn('multi@t.test')).cookie };
  assert.equal((await call('/api/data', { kind: 'event', c: 1, date: '2026-12-30', title: 'm1' }, m.cookie)).status, 200);
  assert.equal((await call('/api/data', { kind: 'event', c: 2, date: '2026-12-30', title: 'm2' }, m.cookie)).status, 403);
  const g = (await call('/api/admin', null, adm.cookie)).json.congregations.find((c) => c.id === 1);
  await publish(1, adm);
  assert.equal((await call('/api/admin', { action: 'cong', id: 1, name: g.name, color: g.color, kind: g.kind, archived: true }, adm.cookie)).status, 200);
  assert.equal((await call('/api/data', { kind: 'event', c: 1, date: '2026-12-31', title: 'nuevo' }, m.cookie)).status, 400, 'archivada: sin nuevas asignaciones');
  assert.ok(!(await call('/api/data')).json.items.some((i) => i.c === 1), 'archivar retira lo público');
  assert.equal((await call('/api/admin', { action: 'cong', name: 'Alborada', color: '#112233', kind: 'church' }, adm.cookie)).status, 409, 'nombre único por distrito');
});

test('salud: /healthz toca la base', async () => { const r = await fetch(base + '/healthz'); assert.equal(r.status, 200); assert.deepEqual(await r.json(), { ok: true }); });
