// Suite base (reescrita): MFA real, publicación explícita antes de leer, dos distritos ficticios.
import test from 'node:test';
import assert from 'node:assert/strict';
import { boot } from './helpers.mjs';
import { totp, newSecret } from '../server.mjs';

const env = await boot();
const { call, db, user, mkUser, base } = env;
test.after(() => env.close());
const publish = (c, who) => call('/api/publish', { congregation: c, action: 'publish' }, who.cookie);

const adm = await user('adm@t.test', { admin: 1 });
const ea = await user('ea@t.test', { congs: [0] });
const eb = await user('eb@t.test', { congs: [1] });
const pub0 = await user('pub0@t.test', { congs: [0], role: 'publicador' });

test('API pública: sin campos privados ni borrados; solo lo publicado', async () => {
  await call('/api/data', { kind: 'elder', c: 0, who: 'E1', phone: '+56911111111', photo: 'data:x', publishPhone: false, publishPhoto: true }, adm.cookie);
  const ev = await call('/api/data', { kind: 'event', c: 0, date: '2026-12-21', title: 'X' }, adm.cookie);
  await publish(0, adm);
  await call('/api/data', { key: ev.json.key, ver: 1, remove: true }, adm.cookie);
  let pub = (await call('/api/data')).json;
  assert.equal(pub.me, null);
  assert.ok(pub.items.some((i) => i.title === 'X'), 'el borrado aún no se publicó: sigue en la revisión vigente');
  await publish(0, adm);
  pub = (await call('/api/data')).json;
  assert.ok(!pub.items.some((i) => i.title === 'X'), 'tras publicar, el borrado se refleja');
  const el = pub.items.find((i) => i.kind === 'elder');
  assert.equal(el.phone, ''); assert.equal(el.photo, 'data:x');
  assert.ok(pub.items.every((i) => !('deleted' in i) && !('publishPhone' in i) && !('phoneBy' in i)));
});

test('permisos: anónimo 401, editor de A no edita B (crear ni modificar), solo admin administra', async () => {
  assert.equal((await call('/api/data', { kind: 'event', c: 0, date: '2026-12-21', title: 'n' })).status, 401);
  const ok = await call('/api/data', { kind: 'event', c: 0, date: '2026-12-22', title: 'mío' }, ea.cookie);
  assert.equal(ok.status, 200);
  assert.equal((await call('/api/data', { kind: 'event', c: 1, date: '2026-12-22', title: 'ajeno' }, ea.cookie)).status, 403);
  assert.equal((await call('/api/data', { key: ok.json.key, ver: 1, kind: 'event', c: 1, date: '2026-12-22', title: 'robo' }, eb.cookie)).status, 403);
  assert.equal((await call('/api/admin', null, ea.cookie)).status, 403);
});

test('concurrencia: versión vieja => 409; validación de fecha/hora', async () => {
  const c = await call('/api/data', { kind: 'event', c: 0, date: '2026-12-23', title: 'v' }, ea.cookie);
  assert.equal((await call('/api/data', { key: c.json.key, ver: 1, kind: 'event', c: 0, date: '2026-12-23', title: 'v2' }, ea.cookie)).status, 200);
  assert.equal((await call('/api/data', { key: c.json.key, ver: 1, kind: 'event', c: 0, date: '2026-12-23', title: 'v3' }, ea.cookie)).status, 409);
  assert.equal((await call('/api/data', { kind: 'event', c: 0, date: '2026-02-30', title: 'x' }, ea.cookie)).status, 400);
  assert.equal((await call('/api/data', { kind: 'event', c: 0, date: '2026-12-23', time: '25:00', title: 'x' }, ea.cookie)).status, 400);
});

test('invitación: un solo uso, vence al reusar', async () => {
  mkUser('z@t.test', { congs: [2] });
  assert.equal((await call('/api/login', { email: 'z@t.test', password: 'clave-segura-123', invite: 'otra' })).status, 401);
  assert.equal((await call('/api/login', { email: 'z@t.test', password: 'clave-segura-123', invite: 'inv-z@t.test' })).status, 200);
  assert.equal((await call('/api/login', { email: 'z@t.test', password: 'otra-clave-123', invite: 'inv-z@t.test' })).status, 401, 'reuso');
});

test('agenda pastoral privada: otro usuario no la ve; cruces se señalan', async () => {
  await call('/api/pastoral', { category: 'Estudio bíblico', title: 'P1', date: '2026-12-24', time: '10:00', finish: '11:00' }, ea.cookie);
  const r = await call('/api/pastoral', { category: 'Estudio bíblico', title: 'P2', date: '2026-12-24', time: '10:30', finish: '11:30' }, ea.cookie);
  assert.deepEqual(r.json.clash, ['P1']);
  assert.equal((await call('/api/pastoral', null, eb.cookie)).json.length, 0);
  assert.equal((await call('/api/pastoral')).status, 403);
});

test('TOTP RFC 6238, PDF con contenido correcto, límite de intentos', async () => {
  assert.equal(totp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 59000), '287082');
  assert.equal(newSecret().length, 32);
  await call('/api/data', { kind: 'event', c: 0, date: '2026-12-29', time: '10:00', title: 'Visible en PDF', who: 'Ana' }, adm.cookie);
  await publish(0, adm);
  const pdf = await fetch(base + '/informativo.pdf?semana=2026-12-28&iglesia=0'); const txt = await pdf.text();
  assert.equal(pdf.status, 200); assert.equal(txt.slice(0, 5), '%PDF-'); assert.ok(txt.includes('Visible en PDF'), 'contenido, no solo firma');
  assert.equal((await fetch(base + '/informativo.pdf?semana=basura')).status, 400);
  for (let i = 0; i < 5; i++) await call('/api/login', { email: 'zz@t.test', password: 'x' });
  assert.equal((await call('/api/login', { email: 'zz@t.test', password: 'x' })).status, 429);
});

test('recepción: nombres públicos, teléfonos no', async () => {
  await call('/api/data', { kind: 'reception', c: 0, date: '2026-12-26', team: [{ role: 'Diácono', name: 'D1', phone: '+56900000000' }] }, adm.cookie);
  await publish(0, adm);
  const r = (await call('/api/data')).json.items.find((i) => i.kind === 'reception');
  assert.equal(r.team[0].name, 'D1'); assert.ok(!('phone' in r.team[0]));
});

test('multi-distrito: membresías múltiples, archivar retira y bloquea, ICS y API v1 coherentes', async () => {
  const sup = await user('root@t.test', { sup: 1 });
  assert.equal((await call('/api/admin', { action: 'district', slug: 'otro-dist', name: 'Otro' }, sup.cookie)).status, 200);
  const adB = await user('adb@t.test', { admin: 1, district: 'osorno-norte' });
  assert.equal((await call('/api/admin', { action: 'district', slug: 'x-dist', name: 'x' }, adB.cookie)).status, 403);
  assert.equal((await call('/api/admin', { email: 'n@t.test', name: 'n', congregations: [0], status: 'Activo', ver: 0 }, adB.cookie)).status, 400, 'no asigna congregaciones de otro distrito');
  const inv = await call('/api/admin', { email: 'multi@t.test', name: 'M', congregations: [0, 1], status: 'Activo', ver: 0 }, adm.cookie);
  const l = await call('/api/login', { email: 'multi@t.test', password: 'clave-segura-123', invite: inv.json.invite });
  const s = await call('/api/2fa/setup', {}, l.cookie); await call('/api/2fa/enable', { code: totp(s.json.secret, env.clock.t) }, l.cookie);
  assert.equal((await call('/api/data', { kind: 'event', c: 1, date: '2026-12-30', title: 'm1' }, l.cookie)).status, 200);
  assert.equal((await call('/api/data', { kind: 'event', c: 2, date: '2026-12-30', title: 'm2' }, l.cookie)).status, 403);
  const g = (await call('/api/admin', null, adm.cookie)).json.congregations.find((c) => c.id === 1);
  await publish(1, adm);
  await call('/api/admin', { action: 'cong', id: 1, name: g.name, color: g.color, kind: g.kind, archived: true }, adm.cookie);
  assert.equal((await call('/api/data', { kind: 'event', c: 1, date: '2026-12-31', title: 'nuevo' }, l.cookie)).status, 400);
  assert.ok(!(await call('/api/data')).json.items.some((i) => i.c === 1), 'archivar retira lo público');
  await call('/api/data', { kind: 'event', c: 0, date: '2026-12-29', time: '10:00', title: 'con hora', who: 'Ana' }, adm.cookie); await publish(0, adm);
  const ics = await fetch(base + '/calendario.ics?iglesia=0'); const txt = await ics.text();
  assert.match(ics.headers.get('content-type'), /text\/calendar/); assert.match(txt, /TZID=America\/Santiago/);
  const v1 = await (await fetch(base + '/api/v1/agenda?desde=2026-12-01&hasta=2026-12-31&iglesia=0')).json();
  assert.ok(v1.actividades.every((a) => a.congregacion_id === 0)); assert.equal((await fetch(base + '/api/v1/agenda?desde=basura')).status, 400);
  assert.ok(!JSON.stringify(v1).includes('phone'));
});

test('salud: /healthz responde y toca la base', async () => { const r = await fetch(base + '/healthz'); assert.equal(r.status, 200); assert.deepEqual(await r.json(), { ok: true }); });
