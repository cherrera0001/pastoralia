// HU-ACCESOS: los 7 escenarios de aceptación con datos sintéticos + reglas de acceso, un test por escenario.
import test from 'node:test';
import assert from 'node:assert/strict';
import { boot } from './helpers.mjs';

const env = await boot();
const { call, db, user, signIn, mkUser } = env;
test.after(() => env.close());
const MIN = 60e3, DAY = 24 * 3600e3;
const adm = await user('admin@t.test', { admin: true, name: 'Admin Uno' });
const adm2 = await user('admin2@t.test', { admin: true, name: 'Admin Dos' });
const admB = await user('adminb@t.test', { admin: true, district: 'osorno-norte' });
const invite = (b, who = adm) => call('/api/admin', { action: 'access', op: 'invite', congregations: [0], role: 'coordinador', ...b }, who.cookie);
const op = (o, email, extra = {}, who = adm) => call('/api/admin', { action: 'access', op: o, email, ...extra }, who.cookie);
const row = async (email) => (await call('/api/admin', null, adm.cookie)).json.users.find((x) => x.email === email);
const history = async (who = adm) => (await call('/api/admin', null, who.cookie)).json.history;

test('E1 visitante sin cuenta abre la agenda publicada', async () => {
  const c = await user('pub0@t.test', { congs: [0], role: 'publicador' });
  await call('/api/data', { kind: 'event', c: 0, date: '2026-12-22', title: 'Evento público E1' }, c.cookie);
  await call('/api/publish', { congregation: 0, action: 'publish' }, c.cookie);
  const r = await call('/api/data'); assert.equal(r.status, 200); assert.equal(r.json.me, null);
  assert.ok(r.json.items.some((i) => i.title === 'Evento público E1'));
});

test('E2 cuenta de Google no invitada no obtiene sesión privada', async () => {
  const r = await signIn('intruso@t.test'); assert.equal(r.status, 403); assert.ok(!r.cookie);
  assert.equal((await call('/api/draft')).status, 401); assert.equal((await call('/api/admin')).status, 403);
  assert.equal((await db.query("SELECT COUNT(*)::int n FROM app_user WHERE lower(email)='intruso@t.test'"))[0].n, 0, 'sin autorregistro');
  assert.equal((await db.query("SELECT COUNT(*)::int n FROM session s JOIN app_user u ON u.id=s.user_id WHERE u.email='intruso@t.test'"))[0].n, 0);
});

test('E3 invitado con el correo correcto acepta una invitación vigente y solo opera en su congregación', async () => {
  assert.equal((await invite({ email: 'reg@t.test', name: 'Registradora' })).status, 200);
  assert.equal((await row('reg@t.test')).state, 'pendiente');
  assert.equal((await signIn('otro@t.test')).status, 403, 'otra cuenta no puede usar la invitación ajena');
  const r = await signIn('reg@t.test'); assert.equal(r.status, 302); assert.ok(r.cookie);
  const after = await row('reg@t.test'); assert.equal(after.state, 'activo'); assert.ok(after.accepted_at);
  assert.equal((await call('/api/data', { kind: 'event', c: 0, date: '2026-12-23', title: 'borrador E3' }, r.cookie)).status, 200);
  assert.equal((await call('/api/data', { kind: 'event', c: 1, date: '2026-12-23', title: 'fuera' }, r.cookie)).status, 403, 'solo su congregación');
  assert.equal((await call('/api/admin', null, r.cookie)).status, 403);
  // vencimiento / reenvío / cancelación
  await invite({ email: 'tarde@t.test', name: 'Tarde' }); await invite({ email: 'cancel@t.test', name: 'Cancelado' });
  env.clock.t += 8 * DAY; for (const x of [adm, adm2, admB]) await x.relogin();
  assert.equal((await row('tarde@t.test')).state, 'expirado'); assert.equal((await signIn('tarde@t.test')).status, 403, 'invitación vencida');
  assert.equal((await op('resend', 'tarde@t.test')).status, 200); assert.equal((await row('tarde@t.test')).state, 'pendiente');
  assert.equal((await signIn('tarde@t.test')).status, 302, 'tras reenviar puede aceptar');
  assert.equal((await op('cancel', 'cancel@t.test')).status, 200); assert.equal((await row('cancel@t.test')).state, 'revocado');
  assert.equal((await signIn('cancel@t.test')).status, 403, 'invitación cancelada no sirve');
  assert.equal((await op('cancel', 'tarde@t.test')).status, 409, 'una cuenta activa no se «cancela»: se revoca');
});

test('E4 registrador guarda un borrador pero no puede publicarlo', async () => {
  const reg = { cookie: (await signIn('reg@t.test')).cookie };
  const d = await call('/api/data', { kind: 'event', c: 0, date: '2026-12-24', title: 'Borrador E4' }, reg.cookie); assert.equal(d.status, 200);
  assert.equal((await call('/api/publish', { congregation: 0, action: 'publish' }, reg.cookie)).status, 403);
  assert.ok(!(await call('/api/data')).json.items.some((i) => i.title === 'Borrador E4'), 'sigue siendo borrador');
});

test('E5 publicador autorizado lo publica y aparece en la vista pública', async () => {
  assert.equal((await invite({ email: 'publi@t.test', name: 'Publicadora', role: 'publicador' })).status, 200);
  const p = { cookie: (await signIn('publi@t.test')).cookie };
  assert.equal((await call('/api/publish', { congregation: 1, action: 'publish' }, p.cookie)).status, 403, 'solo en su congregación');
  assert.equal((await call('/api/publish', { congregation: 0, action: 'publish' }, p.cookie)).status, 200);
  assert.ok((await call('/api/data')).json.items.some((i) => i.title === 'Borrador E4'));
});

test('E6 tras revocar, el usuario pierde acceso incluso con el panel abierto', async () => {
  const s = await signIn('reg@t.test'); const open = s.cookie;      // «panel abierto»: sesión ya emitida
  assert.equal((await call('/api/draft', null, open)).status, 200);
  assert.equal((await op('revoke', 'reg@t.test')).status, 200);
  for (const [path, body] of [['/api/draft'], ['/api/assignments'], ['/api/data', { kind: 'event', c: 0, date: '2026-12-25', title: 'x' }], ['/api/pastoral']])
    assert.ok([401, 403].includes((await call(path, body, open)).status), 'bloqueado: ' + path);
  assert.equal((await call('/api/data', null, open)).json.me, null, 'ni siquiera se reconoce la sesión');
  assert.equal((await db.query("SELECT COUNT(*)::int n FROM session s JOIN app_user u ON u.id=s.user_id WHERE u.email='reg@t.test'"))[0].n, 0);
  assert.equal((await signIn('reg@t.test')).status, 403);
});

test('E7 el administrador ve en el historial quién otorgó y revocó, sin tokens', async () => {
  await op('update', 'publi@t.test', { name: 'Publicadora', role: 'publicador', congregations: [0, 1] });
  const h = await history();
  const ev = (a, l) => h.find((x) => x.action === a && x.label.includes(l));
  assert.equal(ev('Invitó', 'reg@t.test').actor, 'admin@t.test'); assert.ok(ev('Invitó', 'reg@t.test').stamp);
  assert.equal(ev('Revocó acceso', 'reg@t.test').actor, 'admin@t.test'); assert.equal(ev('Aceptó invitación', 'reg@t.test').actor, 'reg@t.test');
  assert.match(ev('Cambió rol o alcance', 'publi@t.test').label, /congregaciones .* → .*Escuela de Valdivia/);
  const r = await row('reg@t.test'); assert.equal(r.revoked_by, 'admin@t.test'); assert.equal(r.invited_by, 'admin@t.test');
  const blob = JSON.stringify([h, (await call('/api/admin', null, adm.cookie)).json]);
  assert.ok(!/token|sid=|token_hash|google_sub|secret/i.test(blob), 'ni tokens ni identificadores de sesión en historial ni listado');
  assert.ok(!(await history(admB)).some((x) => /reg@t|publi@t/.test(x.label)), 'otro distrito no ve este historial');
});

test('R1 reglas: nadie concede fuera de su distrito; el distrito conserva un administrador activo', async () => {
  assert.equal((await invite({ email: 'x1@t.test', name: 'x', congregations: [10] })).status, 400, 'congregación de otro distrito');
  assert.equal((await op('revoke', 'adminb@t.test')).status, 404, 'no actúa sobre otro distrito');
  assert.equal((await op('update', 'admin@t.test', { name: 'x', congregations: [], admin: true }, admB)).status, 404);
  assert.equal((await call('/api/admin', { action: 'access', op: 'invite', email: 'z@t.test', name: 'z', congregations: [0] }, (await user('coordx@t.test', { congs: [0] })).cookie)).status, 403, 'solo administradores');
  assert.equal((await op('revoke', 'admin2@t.test')).status, 200, 'hay otro admin: se puede');
  assert.equal((await op('revoke', 'admin@t.test', {}, adm)).status, 409, 'último administrador: no se revoca');
  assert.equal((await op('update', 'admin@t.test', { name: 'Admin Uno', congregations: [0], admin: false, role: 'coordinador' })).status, 409, 'ni se degrada');
  assert.equal((await row('admin@t.test')).state, 'activo');
  assert.equal((await call('/api/data', null, adm2.cookie)).json.me, null, 'el admin revocado perdió la sesión');
});

test('R2 acciones críticas exigen verificación reciente de Google (reautenticación)', async () => {
  await adm.relogin(); env.clock.t += 20 * MIN;
  const stale = await op('invite', 'nuevo@t.test', { name: 'n', congregations: [0] }); assert.equal(stale.status, 403); assert.equal(stale.json.error, 'reauth_required');
  const pubU = await user('pub2@t.test', { congs: [0], role: 'publicador' }); env.clock.t += 20 * MIN;
  const p = await call('/api/publish', { congregation: 0, action: 'publish' }, pubU.cookie); assert.equal(p.status, 403); assert.equal(p.json.error, 'reauth_required');
  const r = await signIn('admin@t.test', {}, { reauth: true }); assert.equal(r.status, 302, 'reautenticación (prompt=login, max_age) completa');
  assert.equal((await call('/api/admin', { action: 'access', op: 'invite', email: 'nuevo@t.test', name: 'n', congregations: [0], role: 'coordinador' }, r.cookie)).status, 200);
  assert.ok((await history()).some((h) => h.action === 'Reautenticó'));
});

test('R3 Google real no emite auth_time: la reautenticación (prompt=login) igual funciona; un auth_time viejo se rechaza', async () => {
  const r = await signIn('admin@t.test', { noAuthTime: true }, { reauth: true }); assert.equal(r.status, 302, 'sin auth_time, como Google');
  assert.equal((await signIn('admin@t.test', { authTime: Math.floor(Date.now() / 1000) - 3600 }, { reauth: true })).status, 401, 'auth_time de hace una hora no cuenta como reciente');
});
