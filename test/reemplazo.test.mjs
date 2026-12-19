// Recorrido que cambia la vida del pastor: rechazo -> reemplazo -> confirmación -> publicación; variante vencida con UNA excepción.
import test from 'node:test';
import assert from 'node:assert/strict';
import { boot } from './helpers.mjs';

const env = await boot();
const { call, user, clock, base, db } = env;
test.after(() => env.close());
const H = 3600e3;

const coord = await user('coord@t.test', { congs: [0] });
const coordX = await user('coordx@t.test', { congs: [1] });
const pubA = await user('pub@t.test', { congs: [0], role: 'publicador' });
const pastor = await user('pastor@t.test', { congs: [0], role: 'pastor', name: 'Pastor' });
const r1 = await user('r1@t.test', { name: 'Responsable Uno' });
const r2 = await user('r2@t.test', { name: 'Responsable Dos' });
const r3 = await user('r3@t.test', { name: 'Responsable Tres' });
const coordB = await user('coordb@t.test', { district: 'osorno-norte', congs: [10] });
const adminB = await user('adminb@t.test', { district: 'osorno-norte', admin: 1 });
const adminA = await user('admina@t.test', { admin: 1 });

const mkItem = async (title, who = 'Titular') => (await call('/api/data', { kind: 'talk', c: 0, date: '2026-12-26', time: '10:00', title, who }, coord.cookie)).json.key;
const publish = () => call('/api/publish', { congregation: 0, action: 'publish' }, pubA.cookie);
const pubItem = async (title) => (await call('/api/data')).json.items.find((i) => i.title === title);
const draftItem = async (key) => (await call('/api/draft', null, coord.cookie)).json.items.find((i) => i.key === key);
const assign = (key, who, by = coord) => call('/api/assignments', { item_key: key, assignee: who }, by.cookie);
const respond = (id, accept, by) => call(`/api/assignments/${id}/respond`, { accept, note: 'MOTIVO-INTIMO-NO-GUARDAR' }, by.cookie);
const cases = async (by = coord) => (await call('/api/cases', null, by.cookie)).json?.cases;

test('J1 flujo completo: rechaza -> coordinador consigue reemplazo -> confirma -> publicador publica', async () => {
  const key = await mkItem('Predicación J1');
  await publish();
  const a1 = await assign(key, 'r1@t.test'); assert.equal(a1.status, 200);
  assert.equal((await call('/api/assignments', null, r1.cookie)).json.assignments.length, 1);
  assert.equal((await call('/api/assignments', null, r2.cookie)).json.assignments.length, 0, 'privacidad: r2 no ve lo de r1');
  assert.equal((await respond(a1.json.id, true, r2)).status, 403, 'solo el responsable responde');
  // rechazo (con doble clic) abre UN caso
  const [x, y] = await Promise.all([respond(a1.json.id, false, r1), respond(a1.json.id, false, r1)]);
  assert.deepEqual([x.status, y.status], [200, 200]);
  assert.equal((await cases()).filter((c) => c.item.key === key).length, 1, 'un solo caso pese al reintento');
  assert.equal((await respond(a1.json.id, true, r1)).status, 409, 'no se puede revertir un rechazo');
  const caso = (await cases()).find((c) => c.item.key === key);
  // un coordinador de OTRA congregación y de otro distrito no ve ni actúa
  assert.equal((await cases(coordX)).filter((c) => c.item.key === key).length, 0);
  assert.equal((await call(`/api/cases/${caso.id}/replacement`, { assignee: 'r2@t.test' }, coordX.cookie)).status, 403);
  assert.equal((await call(`/api/cases/${caso.id}/replacement`, { assignee: 'r2@t.test' }, coordB.cookie)).status, 403);
  // primer reemplazo rechaza; segundo acepta
  const p2 = await call(`/api/cases/${caso.id}/replacement`, { assignee: 'r2@t.test' }, coord.cookie); assert.equal(p2.status, 200);
  assert.equal((await call(`/api/cases/${caso.id}/replacement`, { assignee: 'r3@t.test' }, coord.cookie)).status, 409, 'no dos propuestas simultáneas');
  assert.equal((await respond(p2.json.id, false, r2)).status, 200);
  const p3 = await call(`/api/cases/${caso.id}/replacement`, { assignee: 'r3@t.test' }, coord.cookie); assert.equal(p3.status, 200);
  assert.equal((await draftItem(key)).who, '', 'titular que rechazó ya no figura; el reemplazo no está confirmado');
  const [ok1, ok2] = await Promise.all([respond(p3.json.id, true, r3), respond(p3.json.id, true, r3)]);
  assert.deepEqual([ok1.status, ok2.status], [200, 200]);
  assert.equal((await db.query("SELECT COUNT(*)::int n FROM assignment WHERE item_id=$1 AND status='aceptada'", [key]))[0].n, 1, 'un único confirmado');
  assert.equal((await cases()).find((c) => c.id === caso.id).status, 'resuelto');
  assert.equal((await draftItem(key)).who, 'Responsable Tres');
  // el pastor NO ve excepción: se resolvió en plazo
  assert.equal((await call('/api/exceptions', null, pastor.cookie)).json.exceptions.length, 0);
  // la vista pública NO cambió hasta publicar
  assert.equal((await pubItem('Predicación J1')).who, 'Titular');
  assert.equal((await call('/api/publish', { congregation: 0, action: 'publish' }, coord.cookie)).status, 403, 'coordinador no publica');
  const pr = await publish(); assert.equal(pr.status, 200);
  const it = await pubItem('Predicación J1'); assert.equal(it.who, 'Responsable Tres'); assert.equal(it.cover, 'confirmada');
  // mismo turno vigente en TODOS los canales, misma revisión, y sin privados
  const data = (await call('/api/data')).json, v1 = (await call('/api/v1/agenda?desde=2026-12-01&hasta=2026-12-31&iglesia=0')).json;
  const ics = (await call('/calendario.ics?iglesia=0')).text, pdf = (await call('/informativo.pdf?semana=2026-12-21&iglesia=0')).text;
  assert.ok(v1.actividades.some((a) => a.id === key && a.responsable === 'Responsable Tres'));
  assert.ok(ics.includes(key) && ics.includes('Responsable Tres'));
  assert.ok(pdf.includes('Responsable Tres'), 'el PDF muestra el responsable correcto, no solo es válido');
  assert.equal(String(v1.revision), String(data.rev)); assert.ok(ics.includes('X-PASTORALIA-REV:' + data.rev)); assert.ok(pdf.includes('revision ' + data.rev));
  for (const t of [JSON.stringify(data), JSON.stringify(v1), ics, pdf]) assert.ok(!t.includes('MOTIVO-INTIMO-NO-GUARDAR'), 'motivo íntimo no se almacena ni sale');
  // auditoría en el distrito correcto y no en el otro
  const hA = (await call('/api/admin', null, adminA.cookie)).json.history.map((h) => h.action);
  for (const a of ['Asignó', 'Rechazó asignación', 'Propuso reemplazo', 'Aceptó asignación', 'Publicó']) assert.ok(hA.includes(a), 'auditoría: ' + a);
  assert.ok(!(await call('/api/admin', null, adminB.cookie)).json.history.some((h) => /Predicación J1|r1@t|r2@t/.test(h.label + h.actor)));
});

test('J2 variante vencida: queda sin cobertura y aparece UNA sola excepción', async () => {
  const key = await mkItem('Predicación J2'); await publish();
  const a1 = await assign(key, 'r1@t.test'); await respond(a1.json.id, false, r1);
  const caso = (await cases()).find((c) => c.item.key === key);
  const p2 = await call(`/api/cases/${caso.id}/replacement`, { assignee: 'r2@t.test' }, coord.cookie); assert.equal(p2.status, 200);
  assert.equal((await call('/api/exceptions', null, pastor.cookie)).json.exceptions.filter((e) => e.item.key === key).length, 0, 'aún dentro de plazo: no escala');
  clock.t += 80 * H; // vence la propuesta y el plazo de resolución
  for (const x of [coord, coordX, pubA, pastor, r1, r2, r3, adminA, adminB, coordB]) await x.relogin(); // las sesiones duran 12 h
  for (let i = 0; i < 3; i++) { // repetir lecturas no duplica
    const ex = (await call('/api/exceptions', null, pastor.cookie)).json.exceptions.filter((e) => e.item.key === key);
    assert.equal(ex.length, 1, 'una sola excepción (lectura ' + (i + 1) + ')');
    assert.ok(!JSON.stringify(ex).includes('MOTIVO'), 'sin motivos íntimos');
  }
  assert.equal((await db.query('SELECT COUNT(*)::int n FROM exception_alert WHERE case_id=$1', [caso.id]))[0].n, 1);
  assert.equal((await cases()).find((c) => c.id === caso.id).status, 'sin_cobertura');
  assert.equal((await respond(p2.json.id, true, r2)).status, 409, 'propuesta vencida no se puede aceptar');
  assert.equal((await call('/api/exceptions', null, coord.cookie)).status, 403, 'coordinador no es destinatario del escalamiento');
  assert.equal((await call('/api/exceptions', null, adminB.cookie)).json.exceptions.length, 0, 'otro distrito no ve la excepción');
  await publish(); assert.equal((await pubItem('Predicación J2')).cover, 'sin_cubrir', 'publicada ≠ cubierta');
  // reabrir con nuevo reemplazo: al confirmar, la excepción se da por atendida; no se crea otra
  const p3 = await call(`/api/cases/${caso.id}/replacement`, { assignee: 'r3@t.test' }, coord.cookie); assert.equal(p3.status, 200);
  await respond(p3.json.id, true, r3);
  assert.equal((await call('/api/exceptions', null, pastor.cookie)).json.exceptions.filter((e) => e.item.key === key).length, 0);
  assert.equal((await db.query('SELECT COUNT(*)::int n FROM exception_alert WHERE case_id=$1', [caso.id]))[0].n, 1);
});

test('J3 reglas: titular que renuncia deja hueco; edición con versión vieja 409; otro distrito sin acceso', async () => {
  const key = await mkItem('Predicación J3');
  const a1 = await assign(key, 'r1@t.test'); await respond(a1.json.id, true, r1);
  assert.equal((await assign(key, 'r2@t.test')).status, 409, 'ya hay confirmado: usar renuncia/caso');
  const stale = await draftItem(key);
  assert.equal((await respond(a1.json.id, false, r1)).status, 200, 'renuncia del titular');
  assert.equal((await cases()).filter((c) => c.item.key === key && c.status === 'abierto').length, 1);
  assert.equal((await call('/api/data', { ...stale, title: 'edición vieja' }, coord.cookie)).status, 409, 'versión vencida (la asignación cambió el registro)');
  assert.equal((await assign(key, 'r2@t.test', coordB)).status, 403);
  assert.equal((await assign(key, 'coordb@t.test')).status, 400, 'no se asigna a cuentas de otro distrito');
  assert.equal((await call('/api/assignments', { item_key: key, assignee: 'r2@t.test' })).status, 401);
});
