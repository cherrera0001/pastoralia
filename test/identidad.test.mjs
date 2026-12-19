// Identidad con Google (OIDC código + PKCE) probada de punta a punta contra un proveedor simulado que firma tokens reales.
import test from 'node:test';
import assert from 'node:assert/strict';
import { boot } from './helpers.mjs';

const env = await boot();
const { call, db, mkUser, signIn, idp, base, user } = env;
test.after(() => env.close());

test('ID1 solo entra quien un administrador registró; el primer ingreso enlaza google_sub', async () => {
  const r0 = await signIn('desconocido@t.test'); assert.equal(r0.status, 403); assert.match(r0.body, /registre tu correo/);
  await mkUser('ana@t.test', { congs: [0] });
  const r = await signIn('ana@t.test', { sub: 'google-sub-ana' }); assert.equal(r.status, 302); assert.ok(r.cookie);
  assert.equal((await db.query("SELECT google_sub FROM app_user WHERE email='ana@t.test'"))[0].google_sub, 'google-sub-ana');
  assert.equal((await call('/api/data', null, r.cookie)).json.me.email, 'ana@t.test');
  assert.equal((await signIn('ana@t.test', { sub: 'OTRA-IDENTIDAD' })).status, 403, 'otra cuenta de Google con el mismo correo no entra');
  assert.equal((await signIn('ANA@T.TEST', { sub: 'google-sub-ana' })).status, 302, 'el correo no distingue mayúsculas');
});

test('ID2 correo no verificado y dominio no permitido se rechazan', async () => {
  await mkUser('beto@t.test', { congs: [0] });
  assert.equal((await signIn('beto@t.test', { email_verified: false })).status, 403, 'correo sin verificar');
  env.cfg.allowedDomains = ['iglesia.cl'];
  try {
    assert.equal((await signIn('beto@t.test', { hd: 'otro.com' })).status, 403, 'dominio ajeno');
    assert.equal((await signIn('beto@t.test')).status, 403, 'sin dominio (cuenta personal) cuando se exige uno');
    assert.equal((await signIn('beto@t.test', { hd: 'iglesia.cl' })).status, 302, 'dominio permitido');
  } finally { env.cfg.allowedDomains = []; }
});

test('ID3 el flujo es de un solo uso: repetir el callback o alterar el state falla', async () => {
  await mkUser('cami@t.test', { congs: [0] }); idp.next = { email: 'cami@t.test' };
  const l = await fetch(base + '/auth/login', { redirect: 'manual' });
  const a = await fetch(l.headers.get('location'), { redirect: 'manual' }); const cb = a.headers.get('location');
  assert.equal((await fetch(cb, { redirect: 'manual' })).status, 302);
  assert.equal((await fetch(cb, { redirect: 'manual' })).status, 400, 'repetición (replay)');
  const l2 = await fetch(base + '/auth/login', { redirect: 'manual' }); const a2 = await fetch(l2.headers.get('location'), { redirect: 'manual' });
  assert.equal((await fetch(a2.headers.get('location').replace(/state=[^&]+/, 'state=falso'), { redirect: 'manual' })).status, 400, 'state alterado');
});

test('ID4 suspender o revocar cierra la sesión al instante; reactivar no la resucita', async () => {
  const adm = await user('adm@t.test', { admin: true });
  const u = await user('temp@t.test', { congs: [0] });
  assert.equal((await call('/api/data', { kind: 'event', c: 0, date: '2026-12-24', title: 'antes' }, u.cookie)).status, 200);
  const cur = (await call('/api/admin', null, adm.cookie)).json.users.find((x) => x.email === 'temp@t.test');
  assert.equal((await call('/api/admin', { ...cur, status: 'Suspendido', congregations: [0] }, adm.cookie)).status, 200);
  assert.equal((await call('/api/data', { kind: 'event', c: 0, date: '2026-12-24', title: 'después' }, u.cookie)).status, 401);
  assert.equal((await signIn('temp@t.test')).status, 403, 'suspendido no puede iniciar sesión');
  const cur2 = (await call('/api/admin', null, adm.cookie)).json.users.find((x) => x.email === 'temp@t.test');
  await call('/api/admin', { ...cur2, status: 'Activo', congregations: [0] }, adm.cookie);
  assert.equal((await call('/api/data', { kind: 'event', c: 0, date: '2026-12-24', title: 'viejo' }, u.cookie)).status, 401, 'la sesión revocada no vuelve');
});

test('ID5 la sesión vence, el cierre de sesión la invalida y sin sesión no se escribe', async () => {
  const u = await user('sess@t.test', { congs: [0] });
  assert.equal((await call('/api/draft', null, u.cookie)).status, 200);
  assert.equal((await call('/auth/logout', {}, u.cookie)).status, 200);
  assert.equal((await call('/api/draft', null, u.cookie)).status, 401, 'cerrada');
  const v = await user('sess2@t.test', { congs: [0] }); env.clock.t += 13 * 3600e3;
  assert.equal((await call('/api/draft', null, v.cookie)).status, 401, 'vencida a las 12 h');
  assert.equal((await call('/api/data', { kind: 'event', c: 0, date: '2026-12-24', title: 'x' })).status, 401);
  assert.equal((await call('/api/data')).status, 200, 'la lectura pública no exige cuenta');
});

test('ID6 CSRF: POST con Origin ajeno o sin JSON se rechaza', async () => {
  const u = await user('csrf@t.test', { congs: [0] });
  const body = { kind: 'event', c: 0, date: '2026-12-24', title: 'csrf' };
  assert.equal((await call('/api/data', body, u.cookie, { headers: { origin: 'https://evil.example' } })).status, 403);
  const r = await fetch(base + '/api/data', { method: 'POST', headers: { cookie: u.cookie, 'content-type': 'text/plain' }, body: JSON.stringify(body) });
  assert.equal(r.status, 415);
  assert.equal((await call('/api/data', body, u.cookie)).status, 200);
});

test('ID7 el cookie de sesión es HttpOnly/SameSite y la base guarda solo el hash', async () => {
  await mkUser('ck@t.test', { congs: [0] }); idp.next = { email: 'ck@t.test' };
  const l = await fetch(base + '/auth/login', { redirect: 'manual' }); const a = await fetch(l.headers.get('location'), { redirect: 'manual' });
  const cb = await fetch(a.headers.get('location'), { redirect: 'manual' }); const sc = cb.headers.get('set-cookie');
  assert.match(sc, /HttpOnly/); assert.match(sc, /SameSite=Lax/);
  const token = sc.split(';')[0].split('=')[1];
  assert.equal((await db.query('SELECT 1 FROM session WHERE token_hash=$1', [token])).length, 0, 'el token en claro no está en la base');
});
