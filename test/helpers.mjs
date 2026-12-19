// Entorno de pruebas: base en memoria, dos distritos ficticios, reloj controlable y MFA REAL (sin apagar el control).
import { openDb, createApp, totp } from '../server.mjs';

export async function boot() {
  delete process.env.PASTORALIA_REQUIRE_2FA; // política real: edición exige segundo factor
  const db = openDb(':memory:');
  const clock = { t: Date.parse('2026-12-19T12:00:00Z') };
  const app = createApp(db, { now: () => clock.t });
  const srv = app.listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  // Distrito A = valdivia-sur (congregaciones 0..3, sembradas). Distrito B ficticio:
  db.prepare("INSERT INTO districts(slug,name,org) VALUES('osorno-norte','Distrito Osorno Norte (ficticio)','')").run();
  db.prepare("INSERT INTO congregations(id,district,name,color,kind) VALUES(10,'osorno-norte','Rahue','#aa3300','church')").run();
  db.prepare("INSERT INTO congregations(id,district,name,color,kind) VALUES(11,'osorno-norte','Pelluco','#00aa33','group')").run();

  const call = async (path, body, cookie, method) => {
    const r = await fetch(base + path, { method: method || (body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* no json */ }
    return { status: r.status, json, text, headers: r.headers, cookie: r.headers.get('set-cookie')?.split(';')[0] };
  };
  // Crea usuario con invitación y membresías. roles: 'coordinador' | 'publicador' | 'pastor'
  const mkUser = (email, { district = 'valdivia-sur', admin = 0, sup = 0, congs = [], role = 'coordinador', name } = {}) => {
    db.prepare('INSERT INTO users(email,name,church,position,status,admin,super,invite,district) VALUES(?,?,?,?,?,?,?,?,?)').run(email, name || email.split('@')[0], congs[0] ?? null, 'Anciano', 'Activo', admin, sup, 'inv-' + email, district);
    for (const c of congs) db.prepare('INSERT INTO memberships(email,congregation,role) VALUES(?,?,?)').run(email, c, role);
  };
  // Alta completa con 2FA real: invitación -> contraseña -> TOTP verificado
  const enroll = async (email) => {
    const l = await call('/api/login', { email, password: 'clave-segura-123', invite: 'inv-' + email });
    if (l.status !== 200) throw new Error('login falló ' + l.status);
    const s = await call('/api/2fa/setup', {}, l.cookie);
    const e = await call('/api/2fa/enable', { code: totp(s.json.secret, clock.t) }, l.cookie);
    if (e.status !== 200) throw new Error('2fa falló');
    return { email, cookie: l.cookie, secret: s.json.secret, code: () => totp(s.json.secret, clock.t) };
  };
  const user = async (email, opts) => { mkUser(email, opts); return enroll(email); };
  return { db, clock, call, base, mkUser, enroll, user, srv, app, close: () => srv.close() };
}
