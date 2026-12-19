// Frontera pública, publicación, historial por distrito e identidad (MFA real).
import test from 'node:test';
import assert from 'node:assert/strict';
import { boot } from './helpers.mjs';
import { totp } from '../server.mjs';

const env = await boot();
const { call, db, user, mkUser, enroll, base } = env;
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
  db.prepare("INSERT INTO items(key,kind,c,who,phone,publish_phone,publish_photo,ver) VALUES('imp1','elder',0,'Importado','+56900000002',1,1,1)").run();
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

// ---------------- Identidad con MFA REAL ----------------
test('I1 sin segundo factor no se edita ni se publica; con él sí', async () => {
  mkUser('nuevo@t.test', { congs: [0] });
  const l = await call('/api/login', { email: 'nuevo@t.test', password: 'clave-segura-123', invite: 'inv-nuevo@t.test' });
  assert.equal(l.status, 200);
  assert.equal((await call('/api/data', { kind: 'event', c: 0, date: '2026-12-24', title: 'x' }, l.cookie)).status, 401, 'sin MFA no edita');
  assert.equal((await call('/api/draft', null, l.cookie)).status, 401);
  const s = await call('/api/2fa/setup', {}, l.cookie);
  assert.equal((await call('/api/2fa/enable', { code: '000000' }, l.cookie)).status, 400);
  assert.equal((await call('/api/data', { kind: 'event', c: 0, date: '2026-12-24', title: 'x' }, l.cookie)).status, 401, 'código incorrecto no habilita');
  await call('/api/2fa/enable', { code: totp(s.json.secret, env.clock.t) }, l.cookie);
  assert.equal((await call('/api/data', { kind: 'event', c: 0, date: '2026-12-24', title: 'x' }, l.cookie)).status, 200);
});

test('I2 login con 2FA exige código vigente; código reutilizado en otra ventana falla', async () => {
  assert.equal((await call('/api/login', { email: 'coord-a@t.test', password: 'clave-segura-123' })).status, 401);
  assert.equal((await call('/api/login', { email: 'coord-a@t.test', password: 'clave-segura-123', code: '123456' })).status, 401);
  assert.equal((await call('/api/login', { email: 'coord-a@t.test', password: 'clave-segura-123', code: coordA.code() })).status, 200);
  const old = coordA.code(); env.clock.t += 5 * 60e3; // cinco minutos después el código anterior ya no vale
  assert.equal((await call('/api/login', { email: 'coord-a@t.test', password: 'clave-segura-123', code: old })).status, 401);
});

test('I3 revocación inmediata de sesión al suspender', async () => {
  const u = await user('temp@t.test', { congs: [0] });
  assert.equal((await call('/api/data', { kind: 'event', c: 0, date: '2026-12-24', title: 'antes' }, u.cookie)).status, 200);
  const cur = (await call('/api/admin', null, adminA.cookie)).json.users.find((x) => x.email === 'temp@t.test');
  await call('/api/admin', { ...cur, status: 'Suspendido', congregations: [0] }, adminA.cookie);
  assert.equal((await call('/api/data', { kind: 'event', c: 0, date: '2026-12-24', title: 'después' }, u.cookie)).status, 401);
});

test('I4 recuperación: admin restablece el 2FA con verificación reciente; no concede roles', async () => {
  const u = await user('perdio@t.test', { congs: [0] });
  const before = (await call('/api/admin', null, adminA.cookie)).json.users.find((x) => x.email === 'perdio@t.test');
  assert.equal((await call('/api/admin', { action: 'reset2fa', email: 'perdio@t.test' }, adminA.cookie)).status, 403, 'sin código reciente del admin');
  assert.equal((await call('/api/admin', { action: 'reset2fa', email: 'perdio@t.test', code: '000000' }, adminA.cookie)).status, 403);
  assert.equal((await call('/api/admin', { action: 'reset2fa', email: 'perdio@t.test', code: coordA.code() }, coordA.cookie)).status, 403, 'un coordinador no puede');
  assert.ok([403, 404].includes((await call('/api/admin', { action: 'reset2fa', email: 'perdio@t.test', code: adminB.code() }, adminB.cookie)).status), 'admin de otro distrito no puede');
  const r = await call('/api/admin', { action: 'reset2fa', email: 'perdio@t.test', code: adminA.code() }, adminA.cookie);
  assert.equal(r.status, 200); assert.ok(r.json.invite);
  assert.equal((await call('/api/data', { kind: 'event', c: 0, date: '2026-12-24', title: 'viejo' }, u.cookie)).status, 401, 'sesión anterior invalidada');
  const l = await call('/api/login', { email: 'perdio@t.test', password: 'otra-clave-segura-1', invite: r.json.invite });
  assert.equal(l.status, 200);
  assert.equal((await call('/api/data', { kind: 'event', c: 0, date: '2026-12-24', title: 'sin-mfa' }, l.cookie)).status, 401, 'debe volver a enrolar 2FA');
  const after = (await call('/api/admin', null, adminA.cookie)).json.users.find((x) => x.email === 'perdio@t.test');
  assert.deepEqual([after.admin, after.congregations], [before.admin, before.congregations], 'sin roles nuevos');
});

test('I5 bloqueo documentado: producción sin proveedor de identidad aprobado deshabilita edición', async () => {
  process.env.NODE_ENV = 'production'; delete process.env.PASTORALIA_IDP_APPROVED;
  try {
    assert.equal((await call('/api/data', { kind: 'event', c: 0, date: '2026-12-24', title: 'prod' }, adminA.cookie)).status, 503);
    assert.equal((await call('/api/publish', { congregation: 0, action: 'publish' }, pubA.cookie)).status, 503);
    assert.equal((await call('/api/data')).status, 200, 'la lectura pública sigue');
    process.env.PASTORALIA_IDP_APPROVED = '1';
    assert.equal((await call('/api/data', { kind: 'event', c: 0, date: '2026-12-24', title: 'prod' }, adminA.cookie)).status, 200);
  } finally { process.env.NODE_ENV = 'test'; delete process.env.PASTORALIA_IDP_APPROVED; }
});
