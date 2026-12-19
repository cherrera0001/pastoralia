process.env.PASTORALIA_REQUIRE_2FA = '0';
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb, createApp } from '../server.mjs';

const db = openDb(':memory:');
const srv = createApp(db).listen(0);
const base = `http://127.0.0.1:${srv.address().port}`;
test.after(() => srv.close());

const call = async (path, body, cookie) => {
  const r = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null), cookie: r.headers.get('set-cookie')?.split(';')[0] };
};
const mkUser = (email, church, admin = 0, invite = 'inv-' + email, district = 'valdivia-sur', sup = 0) => {
  db.prepare('INSERT INTO users(email,name,church,position,status,admin,invite,district,super) VALUES(?,?,?,?,?,?,?,?,?)').run(email, email, church, 'Anciano', 'Activo', admin, invite, district, sup);
  if (!admin && church !== null) db.prepare('INSERT INTO memberships(email,congregation) VALUES(?,?)').run(email, church);
};
const login = async (email) => (await call('/api/login', { email, password: 'clave-segura-123', invite: 'inv-' + email })).cookie;

test('API pública: sin sesión no hay campos privados ni borrados; flags de publicación se respetan', async () => {
  mkUser('a@t.test', 0, 1); const adm = await login('a@t.test');
  await call('/api/data', { kind: 'elder', c: 0, who: 'E1', phone: '+56911111111', photo: 'data:x', publishPhone: false, publishPhoto: true }, adm);
  const del = await call('/api/data', { kind: 'event', c: 0, date: '2026-12-21', title: 'X' }, adm);
  await call('/api/data', { key: del.json.key, ver: 1, remove: true }, adm);
  const pub = (await call('/api/data')).json;
  assert.equal(pub.me, null);
  const el = pub.items.find((i) => i.kind === 'elder');
  assert.equal(el.phone, ''); assert.equal(el.photo, 'data:x');
  assert.ok(!pub.items.some((i) => i.title === 'X'), 'registro eliminado no debe salir');
  assert.ok(pub.items.every((i) => !('deleted' in i) && !('publishPhone' in i)));
});

test('permisos: anónimo 401, editor de A no edita B (crear ni modificar), admin sí', async () => {
  mkUser('ea@t.test', 0); mkUser('eb@t.test', 1);
  const ea = await login('ea@t.test'), eb = await login('eb@t.test'), adm = await login('a@t.test').catch(() => null);
  assert.equal((await call('/api/data', { kind: 'event', c: 0, date: '2026-12-21', title: 'n' })).status, 401);
  const ok = await call('/api/data', { kind: 'event', c: 0, date: '2026-12-22', title: 'mío' }, ea);
  assert.equal(ok.status, 200);
  assert.equal((await call('/api/data', { kind: 'event', c: 1, date: '2026-12-22', title: 'ajeno' }, ea)).status, 403);
  // eb intenta mover el registro de c=0 hacia su propia congregación
  assert.equal((await call('/api/data', { key: ok.json.key, ver: 1, kind: 'event', c: 1, date: '2026-12-22', title: 'robo' }, eb)).status, 403);
  assert.equal((await call('/api/admin', null, ea)).status, 403);
});

test('concurrencia: versión vieja => 409; validación de fecha/hora', async () => {
  const ea = await login('ea@t.test').catch(() => null);
  const r = await call('/api/login', { email: 'ea@t.test', password: 'clave-segura-123' }); const ck = r.cookie;
  const c = await call('/api/data', { kind: 'event', c: 0, date: '2026-12-23', title: 'v' }, ck);
  assert.equal((await call('/api/data', { key: c.json.key, ver: 1, kind: 'event', c: 0, date: '2026-12-23', title: 'v2' }, ck)).status, 200);
  assert.equal((await call('/api/data', { key: c.json.key, ver: 1, kind: 'event', c: 0, date: '2026-12-23', title: 'v3' }, ck)).status, 409);
  assert.equal((await call('/api/data', { kind: 'event', c: 0, date: '2026-02-30', title: 'x' }, ck)).status, 400);
  assert.equal((await call('/api/data', { kind: 'event', c: 0, date: '2026-12-23', time: '25:00', title: 'x' }, ck)).status, 400);
});

test('invitación: un solo uso; suspender revoca sesión', async () => {
  mkUser('z@t.test', 2, 0, 'inv-z');
  assert.equal((await call('/api/login', { email: 'z@t.test', password: 'clave-segura-123', invite: 'otra' })).status, 401);
  const ok = await call('/api/login', { email: 'z@t.test', password: 'clave-segura-123', invite: 'inv-z' });
  assert.equal(ok.status, 200);
  assert.equal((await call('/api/login', { email: 'z@t.test', password: 'otra-clave-123', invite: 'inv-z' })).status, 401, 'reuso de invitación');
  const adm = (await call('/api/login', { email: 'a@t.test', password: 'clave-segura-123' })).cookie;
  await call('/api/admin', { email: 'z@t.test', name: 'z', congregations: [2], status: 'Suspendido', ver: 1 }, adm);
  assert.equal((await call('/api/data', null, ok.cookie)).json.me, null, 'sesión revocada');
});

test('agenda pastoral privada: otro usuario no la ve; cruces se señalan', async () => {
  const ea = (await call('/api/login', { email: 'ea@t.test', password: 'clave-segura-123' })).cookie;
  const eb = (await call('/api/login', { email: 'eb@t.test', password: 'clave-segura-123' })).cookie;
  await call('/api/pastoral', { category: 'Estudio bíblico', title: 'P1', date: '2026-12-24', time: '10:00', finish: '11:00' }, ea);
  const r = await call('/api/pastoral', { category: 'Estudio bíblico', title: 'P2', date: '2026-12-24', time: '10:30', finish: '11:30' }, ea);
  assert.deepEqual(r.json.clash, ['P1']);
  assert.equal((await call('/api/pastoral', null, eb)).json.length, 0);
  assert.equal((await call('/api/pastoral')).status, 403);
});

test('2FA: TOTP RFC 6238 vector y flujo de activación; PDF y límite de intentos', async () => {
  const { totp, newSecret } = await import('../server.mjs');
  // vector RFC 6238 (SHA-1, secreto ASCII "12345678901234567890" en base32), T=59 => 94287082 -> 6 díg. 287082
  assert.equal(totp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 59000), '287082');
  assert.equal(newSecret().length, 32);
  mkUser('m@t.test', 0); const ck = await login('m@t.test');
  const s = await call('/api/2fa/setup', {}, ck); assert.equal(s.status, 200);
  assert.equal((await call('/api/2fa/enable', { code: '000000' }, ck)).status, 400);
  assert.equal((await call('/api/2fa/enable', { code: totp(s.json.secret) }, ck)).status, 200);
  assert.equal((await call('/api/login', { email: 'm@t.test', password: 'clave-segura-123' })).status, 401, 'sin código');
  assert.equal((await call('/api/login', { email: 'm@t.test', password: 'clave-segura-123', code: totp(s.json.secret) })).status, 200);
  const pdf = await fetch(base + '/informativo.pdf?semana=2026-12-21&iglesia=0');
  assert.equal(pdf.status, 200); assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.equal((await pdf.text()).slice(0, 5), '%PDF-');
  assert.equal((await fetch(base + '/informativo.pdf?semana=basura')).status, 400);
  for (let i = 0; i < 5; i++) await call('/api/login', { email: 'zz@t.test', password: 'x' });
  assert.equal((await call('/api/login', { email: 'zz@t.test', password: 'x' })).status, 429);
});

test('recepción: nombres públicos, teléfonos no', async () => {
  const adm = (await call('/api/login', { email: 'a@t.test', password: 'clave-segura-123' })).cookie;
  await call('/api/data', { kind: 'reception', c: 0, date: '2026-12-26', team: [{ role: 'Diácono', name: 'D1', phone: '+56900000000' }] }, adm);
  const r = (await call('/api/data')).json.items.find((i) => i.kind === 'reception');
  assert.equal(r.team[0].name, 'D1'); assert.ok(!('phone' in r.team[0]));
});

test('multi-distrito: aislamiento, membresías múltiples, archivar congregación, ICS y API v1', async () => {
  const sup = await (async () => { mkUser('root@t.test', null, 0, 'inv-root@t.test', 'valdivia-sur', 1); return login('root@t.test'); })();
  // super crea otro distrito y una congregación en él
  assert.equal((await call('/api/admin', { action: 'district', slug: 'osorno-norte', name: 'Distrito Osorno Norte' }, sup)).status, 200);
  const nc = await call('/api/admin?distrito=osorno-norte', { action: 'cong', name: 'Rahue', color: '#aa3300', kind: 'church' }, sup);
  assert.equal(nc.status, 200); const rahue = nc.json.id;
  mkUser('ad2@t.test', null, 1, 'inv-ad2@t.test', 'osorno-norte'); const ad2 = await login('ad2@t.test');
  // admin de Osorno no toca Valdivia ni crea distritos
  assert.equal((await call('/api/data', { kind: 'event', c: 0, date: '2026-12-30', title: 'cruce' }, ad2)).status, 403);
  assert.equal((await call('/api/admin', { action: 'district', slug: 'otro-dist', name: 'x' }, ad2)).status, 403);
  assert.equal((await call('/api/data', { kind: 'event', c: rahue, date: '2026-12-30', time: '18:00', title: 'Oración Rahue', who: 'Ana' }, ad2)).status, 200);
  // el distrito Valdivia no ve eventos de Osorno y viceversa
  const val = (await call('/api/data')).json, osr = (await call('/api/data?distrito=osorno-norte')).json;
  assert.ok(!val.items.some((i) => i.title === 'Oración Rahue') && osr.items.some((i) => i.title === 'Oración Rahue'));
  assert.deepEqual(osr.congs.map((c) => c.name), ['Rahue']);
  assert.equal((await call('/api/data?distrito=no-existe')).status, 404);
  // admin de Osorno no puede dar membresía en congregación de Valdivia
  assert.equal((await call('/api/admin', { email: 'n@t.test', name: 'n', congregations: [0], status: 'Activo', ver: 0 }, ad2)).status, 400);
  // membresías múltiples
  const adm = (await call('/api/login', { email: 'a@t.test', password: 'clave-segura-123' })).cookie;
  const inv = await call('/api/admin', { email: 'multi@t.test', name: 'M', congregations: [0, 1], status: 'Activo', ver: 0 }, adm);
  const mk = (await call('/api/login', { email: 'multi@t.test', password: 'clave-segura-123', invite: inv.json.invite })).cookie;
  assert.equal((await call('/api/data', { kind: 'event', c: 1, date: '2026-12-30', title: 'm1' }, mk)).status, 200);
  assert.equal((await call('/api/data', { kind: 'event', c: 2, date: '2026-12-30', title: 'm2' }, mk)).status, 403);
  // archivar: bloquea nuevas asignaciones, conserva historial
  const g = (await call('/api/admin', null, adm)).json.congregations.find((c) => c.id === 1);
  await call('/api/admin', { action: 'cong', id: 1, name: g.name, color: g.color, kind: g.kind, archived: true }, adm);
  assert.equal((await call('/api/data', { kind: 'event', c: 1, date: '2026-12-31', title: 'nuevo' }, mk)).status, 400);
  // ICS + API v1 (públicos, solo proyección pública)
  await call('/api/data', { kind: 'event', c: 0, date: '2026-12-29', time: '10:00', title: 'con hora', who: 'Ana' }, adm);
  const ics = await fetch(base + '/calendario.ics?iglesia=0'); const txt = await ics.text();
  assert.match(ics.headers.get('content-type'), /text\/calendar/); assert.match(txt, /BEGIN:VCALENDAR/); assert.match(txt, /TZID=America\/Santiago/);
  const v1 = await (await fetch(base + '/api/v1/agenda?desde=2026-12-01&hasta=2026-12-31&iglesia=0')).json();
  assert.ok(Array.isArray(v1.actividades)); assert.ok(v1.actividades.every((a) => a.congregacion_id === 0));
  assert.equal((await fetch(base + '/api/v1/agenda?desde=basura')).status, 400);
  assert.ok(!JSON.stringify(v1).includes('phone'));
});

test('salud: /healthz responde y toca la base', async () => { const r = await fetch(base + '/healthz'); assert.equal(r.status, 200); assert.deepEqual(await r.json(), { ok: true }); });
