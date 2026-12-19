// PastoralIA — servidor sin dependencias (Node >= 24, node:sqlite).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SEED_CONGS = [['Alborada', '#3979dc', 'church'], ['Escuela de Valdivia', '#149982', 'church'], ['Fe y Esperanza', '#e18b30', 'group'], ['Estrella de la Mañana', '#9468d3', 'group']];
const KINDS = new Set(['talk', 'shift', 'event', 'elder', 'board', 'reception']);
const TZ = 'America/Santiago';

export function openDb(file = process.env.PASTORALIA_DB || path.join(ROOT, 'data.db')) {
  const db = new DatabaseSync(file);
  db.exec(`
  PRAGMA journal_mode=WAL;
  CREATE TABLE IF NOT EXISTS items(
    key TEXT PRIMARY KEY, kind TEXT NOT NULL, c INTEGER, date TEXT, "end" TEXT, time TEXT,
    title TEXT, who TEXT, ref TEXT, desc TEXT, ministries TEXT DEFAULT '[]', team TEXT DEFAULT '[]',
    phone TEXT, photo TEXT, publish_phone INTEGER DEFAULT 0, publish_photo INTEGER DEFAULT 0,
    ver INTEGER DEFAULT 1, deleted INTEGER DEFAULT 0);
  CREATE TABLE IF NOT EXISTS users(
    email TEXT PRIMARY KEY, name TEXT, church INTEGER, position TEXT,
    status TEXT DEFAULT 'Activo', admin INTEGER DEFAULT 0, pass TEXT, invite TEXT, ver INTEGER DEFAULT 1, totp TEXT, totp_pending TEXT);
  CREATE TABLE IF NOT EXISTS districts(slug TEXT PRIMARY KEY, name TEXT NOT NULL, org TEXT DEFAULT '');
  CREATE TABLE IF NOT EXISTS congregations(id INTEGER PRIMARY KEY AUTOINCREMENT, district TEXT NOT NULL, name TEXT NOT NULL, color TEXT DEFAULT '#3979dc', kind TEXT DEFAULT 'church', archived INTEGER DEFAULT 0);
  CREATE TABLE IF NOT EXISTS memberships(email TEXT NOT NULL, congregation INTEGER NOT NULL, role TEXT DEFAULT 'coordinador', PRIMARY KEY(email, congregation));
  CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, email TEXT, exp INTEGER);
  CREATE TABLE IF NOT EXISTS history(id INTEGER PRIMARY KEY AUTOINCREMENT, stamp TEXT, actor TEXT, action TEXT, label TEXT);
  CREATE TABLE IF NOT EXISTS publications(id INTEGER PRIMARY KEY AUTOINCREMENT, congregation INTEGER NOT NULL, rev INTEGER NOT NULL, action TEXT NOT NULL, of_rev INTEGER,
    actor TEXT, at TEXT, withdrawn INTEGER DEFAULT 0, snapshot TEXT NOT NULL, UNIQUE(congregation, rev));
  CREATE TABLE IF NOT EXISTS cases(id INTEGER PRIMARY KEY AUTOINCREMENT, item_key TEXT NOT NULL, congregation INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'abierto',
    opened_by TEXT, opened_at INTEGER, escalate_at INTEGER, ver INTEGER DEFAULT 1);
  CREATE UNIQUE INDEX IF NOT EXISTS one_open_case ON cases(item_key) WHERE status='abierto';
  CREATE TABLE IF NOT EXISTS assignments(id INTEGER PRIMARY KEY AUTOINCREMENT, item_key TEXT NOT NULL, congregation INTEGER NOT NULL, assignee TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'propuesta', due INTEGER, case_id INTEGER, created_by TEXT, created_at INTEGER, ver INTEGER DEFAULT 1);
  CREATE UNIQUE INDEX IF NOT EXISTS one_confirmed ON assignments(item_key) WHERE status='aceptada';
  CREATE UNIQUE INDEX IF NOT EXISTS one_pending ON assignments(item_key) WHERE status='propuesta';
  CREATE TABLE IF NOT EXISTS exceptions(id INTEGER PRIMARY KEY AUTOINCREMENT, case_id INTEGER NOT NULL UNIQUE, congregation INTEGER NOT NULL, reason TEXT, status TEXT DEFAULT 'abierta', created_at INTEGER, resolved_by TEXT);
  CREATE TABLE IF NOT EXISTS pastoral(
    id INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT, category TEXT, title TEXT, date TEXT, "endDate" TEXT,
    time TEXT, finish TEXT, c INTEGER, place TEXT, notes TEXT, done INTEGER DEFAULT 0, ver INTEGER DEFAULT 1);
  `);
  for (const col of ["district TEXT DEFAULT 'valdivia-sur'", 'super INTEGER DEFAULT 0']) { try { db.exec('ALTER TABLE users ADD COLUMN ' + col); } catch { /* ya existe */ } }
  for (const [t, col] of [['items', 'phone_by TEXT'], ['items', 'photo_by TEXT'], ['history', 'district TEXT']]) { try { db.exec(`ALTER TABLE ${t} ADD COLUMN ${col}`); } catch { /* ya existe */ } }
  if (!db.prepare('SELECT 1 FROM districts').get()) {
    db.prepare('INSERT INTO districts(slug,name,org) VALUES(?,?,?)').run('valdivia-sur', 'Distrito Valdivia Sur', 'Iglesia Adventista del Séptimo Día');
    SEED_CONGS.forEach(([n, c, k], i) => db.prepare('INSERT INTO congregations(id,district,name,color,kind) VALUES(?,?,?,?,?)').run(i, 'valdivia-sur', n, c, k)); // ids 0..3 = índices del original
  }
  // migración: users.church (modelo antiguo) -> membresías
  db.exec("INSERT OR IGNORE INTO memberships(email,congregation,role) SELECT email, church, 'coordinador' FROM users WHERE church IS NOT NULL AND admin=0");
  db.exec("UPDATE history SET district=(SELECT district FROM users WHERE users.email=history.actor) WHERE district IS NULL");
  // Migración: congregaciones con registros pero sin revisión publicada conservan su vista actual como revisión 1 (sin contactos sin decisión).
  for (const g of db.prepare('SELECT id FROM congregations').all())
    if (!db.prepare('SELECT 1 FROM publications WHERE congregation=?').get(g.id) && db.prepare('SELECT 1 FROM items WHERE c=? AND deleted=0').get(g.id)) publishSnapshot(db, g.id, 'migración', 'publish');
  return db;
}

const COVER = (db, key) => {
  if (db.prepare("SELECT 1 FROM assignments WHERE item_key=? AND status='aceptada'").get(key)) return 'confirmada';
  if (db.prepare("SELECT 1 FROM assignments WHERE item_key=? AND status='propuesta'").get(key)) return 'pendiente';
  if (db.prepare("SELECT 1 FROM cases WHERE item_key=? AND status IN ('abierto','sin_cobertura')").get(key)) return 'sin_cubrir';
  return null;
};
// Proyección pública de UNA congregación a partir de sus registros vivos. Contacto: bandera activa Y decisión registrada.
export function projectItems(db, items) {
  const elders = new Map(items.filter((i) => i.kind === 'elder').flatMap((e) => [[e.key, e], [e.who, e]]));
  const okPhone = (e) => !!e && e.publishPhone && !!e.phoneBy, okPhoto = (e) => !!e && e.publishPhoto && !!e.photoBy;
  return items.map((i) => {
    const pub = { ...i };
    for (const k of ['deleted', 'publishPhone', 'publishPhoto', 'phoneBy', 'photoBy']) delete pub[k];
    if (i.kind === 'elder') { pub.who = i.who || i.title; pub.phone = okPhone(i) ? i.phone : ''; pub.photo = okPhoto(i) ? i.photo : ''; }
    else if (i.kind === 'shift') { const e = elders.get(i.ref) || elders.get(i.who); pub.phone = okPhone(e) ? e.phone : ''; pub.photo = okPhoto(e) ? e.photo : ''; }
    else { pub.phone = ''; pub.photo = ''; }
    if (i.kind === 'reception') pub.team = i.team.map(({ role, name }) => ({ role, name })); // teléfonos de diáconos nunca son públicos
    if (['talk', 'shift', 'event'].includes(i.kind)) pub.cover = COVER(db, i.key);
    return pub;
  });
}
const liveItems = (db, c) => db.prepare('SELECT * FROM items WHERE deleted=0 AND c=?').all(c).map(parseItem);
// Publica/revierte/retira: SIEMPRE agrega una revisión (no se reescribe la historia).
export function publishSnapshot(db, c, actor, action, ofRev = null, atIso = new Date().toISOString()) {
  const last = db.prepare('SELECT MAX(rev) r FROM publications WHERE congregation=?').get(c).r || 0;
  let snapshot, withdrawn = 0;
  if (action === 'withdraw') { snapshot = []; withdrawn = 1; }
  else if (action === 'revert') { const old = db.prepare('SELECT snapshot,withdrawn FROM publications WHERE congregation=? AND rev=?').get(c, ofRev); if (!old) return null; snapshot = JSON.parse(old.snapshot); withdrawn = old.withdrawn; }
  else snapshot = projectItems(db, liveItems(db, c));
  const r = db.prepare('INSERT INTO publications(congregation,rev,action,of_rev,actor,at,withdrawn,snapshot) VALUES(?,?,?,?,?,?,?,?)').run(c, last + 1, action, ofRev, actor, atIso, withdrawn, JSON.stringify(snapshot));
  return { rev: last + 1, id: Number(r.lastInsertRowid) };
}

const hash = (p, salt = crypto.randomBytes(16).toString('hex')) =>
  salt + ':' + crypto.scryptSync(p, salt, 32).toString('hex');
const checkPass = (p, stored) => {
  if (!stored) return false;
  const [salt, h] = stored.split(':');
  const a = Buffer.from(h, 'hex'), b = crypto.scryptSync(p, salt, 32);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

// ---- TOTP (RFC 6238, SHA-1, 6 dígitos, 30 s) ----
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const b32enc = (buf) => { let bits = '', out = ''; for (const b of buf) bits += b.toString(2).padStart(8, '0'); for (let i = 0; i < bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)]; return out; };
const b32dec = (s) => { let bits = ''; for (const ch of s.replace(/=+$/, '')) bits += B32.indexOf(ch).toString(2).padStart(5, '0'); const o = []; for (let i = 0; i + 8 <= bits.length; i += 8) o.push(parseInt(bits.slice(i, i + 8), 2)); return Buffer.from(o); };
export function totp(secret, t = Date.now()) {
  const ctr = Buffer.alloc(8); ctr.writeBigUInt64BE(BigInt(Math.floor(t / 30000)));
  const h = crypto.createHmac('sha1', b32dec(secret)).update(ctr).digest(), o = h[19] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, '0');
}
const totpOk = (secret, code, now = Date.now()) => [-1, 0, 1].some((w) => { const a = Buffer.from(totp(secret, now + w * 30000)), b = Buffer.from(String(code || '')); return a.length === b.length && crypto.timingSafeEqual(a, b); });
export const newSecret = () => b32enc(crypto.randomBytes(20));

// ---- PDF mínimo (Helvetica, WinAnsi) ----
export function makePdf(title, lines) {
  const esc = (t) => Buffer.from(t, 'latin1').toString('latin1').replace(/[\\()]/g, '\\$&').replace(/[^\x20-\xff]/g, '?');
  const perPage = 44, pages = []; for (let i = 0; i < Math.max(lines.length, 1); i += perPage) pages.push(lines.slice(i, i + perPage));
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'];
  pages.forEach((pl, n) => {
    let c = `BT /F1 16 Tf 50 800 Td (${esc(title)}) Tj ET\n`; pl.forEach((l, i) => { c += `BT /F1 10 Tf 50 ${770 - i * 16} Td (${esc(l)}) Tj ET\n`; });
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + n * 2} 0 R >>`, `<< /Length ${Buffer.byteLength(c, 'latin1')} >>\nstream\n${c}endstream`);
  });
  let out = '%PDF-1.4\n', xref = [];
  objs.forEach((o, i) => { xref.push(Buffer.byteLength(out, 'latin1')); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + xref.map((p) => String(p).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}
const fails = new Map(); // limitador de intentos de login
const throttled = (k) => (fails.get(k) || []).filter((t) => t > Date.now() - 600000).length >= 5;
const failed = (k) => fails.set(k, [...(fails.get(k) || []).filter((t) => t > Date.now() - 600000), Date.now()]);

const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: TZ }).format(new Date());
const validDate = (s) => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) && new Date(s).toISOString().startsWith(s);
const validTime = (s) => !s || /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

const parseItem = (r) => ({
  kind: r.kind, key: r.key, c: r.c, date: r.date, end: r.end, time: r.time || '', title: r.title || '',
  who: r.who || '', ref: r.ref || '', desc: r.desc || '', ministries: JSON.parse(r.ministries || '[]'),
  team: JSON.parse(r.team || '[]'), phone: r.phone || '', photo: r.photo || '',
  publishPhone: !!r.publish_phone, publishPhoto: !!r.publish_photo, phoneBy: r.phone_by || null, photoBy: r.photo_by || null, ver: r.ver, deleted: !!r.deleted,
});

export function createApp(db, opts = {}) {
  const now = opts.now || (() => Date.now());
  const IDP_LOCK = () => process.env.NODE_ENV === 'production' && process.env.PASTORALIA_IDP_APPROVED !== '1'; // edición con datos reales bloqueada hasta aprobar proveedor de identidad (D-2)
  const q = (sql, ...a) => db.prepare(sql).all(...a);
  const one = (sql, ...a) => db.prepare(sql).get(...a);
  const run = (sql, ...a) => db.prepare(sql).run(...a);
  const log = (actor, action, label, district) => run('INSERT INTO history(stamp,actor,action,label,district) VALUES(?,?,?,?,?)', new Date(now()).toISOString(), actor, action, label, district ?? one('SELECT district FROM users WHERE email=?', actor)?.district ?? null);
  const cookies = (req) => Object.fromEntries((req.headers.cookie || '').split(/;\s*/).filter(Boolean).map((c) => c.split('=').map(decodeURIComponent)));
  const REQUIRE_2FA = process.env.PASTORALIA_REQUIRE_2FA !== '0'; // por defecto: edición exige segundo factor
  const rawSession = (req) => {
    const t = cookies(req).sid; if (!t) return null;
    const s = one('SELECT * FROM sessions WHERE token=?', t);
    if (!s || s.exp < now()) return null;
    const u = one('SELECT * FROM users WHERE email=?', s.email);
    return u && u.status === 'Activo' ? u : null; // suspendido/revocado => solo vista pública
  };
  const session = (req) => { const u = rawSession(req); return u && (!REQUIRE_2FA || u.totp) ? u : null; };
  // Alcance de edición: admin = todo el distrito; usuario = solo su congregación.
  const cong = (id) => (id === null || id === undefined ? null : one('SELECT * FROM congregations WHERE id=?', id));
  const defaultDistrict = () => one('SELECT slug FROM districts ORDER BY rowid LIMIT 1')?.slug;
  const districtOf = (url) => { const d = url.searchParams.get('distrito') || defaultDistrict(); return one('SELECT * FROM districts WHERE slug=?', d); };
  // Permisos: super = plataforma; admin = su distrito; coordinador = solo las congregaciones de sus membresías. Denegación por defecto.
  const canEdit = (u, c) => {
    if (!u) return false; if (u.super === 1) return true;
    const g = cong(c); if (u.admin === 1) return !g || g.district === u.district;
    return !!g && g.district === u.district && !!one("SELECT 1 FROM memberships WHERE email=? AND congregation=? AND role IN ('coordinador','publicador')", u.email, c);
  };
  // Publicar es un permiso distinto de editar (HU-24): admin del distrito, plataforma o rol «publicador» en esa congregación.
  const canPublish = (u, c) => {
    if (!u) return false; if (u.super === 1) return true;
    const g = cong(c); if (!g || g.district !== u.district) return false; if (u.admin === 1) return true;
    return !!one("SELECT 1 FROM memberships WHERE email=? AND congregation=? AND role='publicador'", u.email, c);
  };
  const isPastor = (u, c) => !!u && (u.super === 1 || (!!cong(c) && cong(c).district === u.district && (u.admin === 1 || !!one("SELECT 1 FROM memberships WHERE email=? AND congregation=? AND role='pastor'", u.email, c))));
  const memberOf = (u) => q('SELECT congregation FROM memberships WHERE email=?', u.email).map((r) => r.congregation);

  // Vista pública = última revisión publicada de cada congregación del distrito (nunca los registros editables).
  function publicItems(district) {
    const rows = q('SELECT p.* FROM publications p JOIN congregations g ON g.id=p.congregation WHERE g.district=? AND p.rev=(SELECT MAX(rev) FROM publications WHERE congregation=p.congregation)', district);
    return rows.flatMap((r) => JSON.parse(r.snapshot));
  }
  const revisionOf = (district) => one('SELECT MAX(p.id) m FROM publications p JOIN congregations g ON g.id=p.congregation WHERE g.district=?', district).m || 0;

  function saveItem(u, b) {
    if (b && b.key && (b.remove || b.restore)) { // borrar/recuperar: solo necesita clave y versión
      const cur = one('SELECT * FROM items WHERE key=?', b.key);
      if (!cur) return [404, { error: 'no existe' }];
      if (!canEdit(u, cur.c)) return [403, { error: 'sin permiso' }];
      const label = `${cur.kind} · ${cur.title || cur.who || ''} ${cur.date || ''}`.trim();
      if (b.remove) {
        if (cur.ver !== b.ver) return [409, { error: 'registro cambió; actualiza' }];
        run('UPDATE items SET deleted=1, ver=ver+1 WHERE key=?', b.key); log(u.email, 'Eliminó', label, cong(cur.c)?.district);
      } else { run('UPDATE items SET deleted=0, ver=ver+1 WHERE key=?', b.key); log(u.email, 'Recuperó', label, cong(cur.c)?.district); }
      return [200, { ok: true }];
    }
    if (!b || !KINDS.has(b.kind)) return [400, { error: 'kind inválido' }];
    const c = b.c === null || b.c === undefined ? null : Number(b.c);
    const g = cong(c); if (c !== null && (!g || (g.archived && !b.key))) return [400, { error: g?.archived ? 'congregación archivada' : 'congregación inválida' }];
    if (!canEdit(u, c)) return [403, { error: 'sin permiso para esta congregación' }];
    if (b.kind !== 'elder' && b.kind !== 'board' && !validDate(b.date)) return [400, { error: 'fecha inválida' }];
    if (b.end && (!validDate(b.end) || b.end < b.date)) return [400, { error: 'fecha de término inválida' }];
    if (!validTime(b.time)) return [400, { error: 'hora inválida' }];
    const label = `${b.kind} · ${b.title || b.who || ''} ${b.date || ''}`.trim();
    const row = [c, b.date || null, b.end || b.date || null, b.time || '', String(b.title || '').slice(0, 160), String(b.who || '').slice(0, 160),
      String(b.ref || ''), String(b.desc || '').slice(0, 2000), JSON.stringify(b.ministries || []), JSON.stringify(b.team || []),
      String(b.phone || '').slice(0, 30), String(b.photo || '').slice(0, 300000), b.publishPhone === true ? 1 : 0, b.publishPhoto === true ? 1 : 0];
    if (!b.key) {
      const key = crypto.randomUUID();
      run(`INSERT INTO items(key,kind,c,date,"end",time,title,who,ref,desc,ministries,team,phone,photo,publish_phone,publish_photo,phone_by,photo_by,ver) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)`, key, b.kind, ...row, row[12] ? u.email : null, row[13] ? u.email : null);
      log(u.email, 'Creó', label, g?.district); return [200, { key, ver: 1 }];
    }
    const cur = one('SELECT * FROM items WHERE key=?', b.key);
    if (!cur) return [404, { error: 'no existe' }];
    if (!canEdit(u, cur.c)) return [403, { error: 'sin permiso' }]; // también sobre el registro original
    const r = db.prepare(`UPDATE items SET c=?,date=?,"end"=?,time=?,title=?,who=?,ref=?,desc=?,ministries=?,team=?,phone=?,photo=?,publish_phone=?,publish_photo=?,phone_by=?,photo_by=?,ver=ver+1 WHERE key=? AND ver=?`)
      .run(...row, row[12] ? (cur.publish_phone ? cur.phone_by || u.email : u.email) : null, row[13] ? (cur.publish_photo ? cur.photo_by || u.email : u.email) : null, b.key, b.ver);
    if (r.changes === 0) return [409, { error: 'registro cambió; actualiza' }];
    log(u.email, 'Editó', label, g?.district); return [200, { ok: true, ver: b.ver + 1 }];
  }

  const conflict = (a, b) => a.date <= (b.endDate || b.date) && b.date <= (a.endDate || a.date) && a.time && b.time &&
    (a.date + a.time) < ((b.endDate || b.date) + (b.finish || b.time)) && (b.date + b.time) < ((a.endDate || a.date) + (a.finish || a.time));

  async function handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const send = (code, obj, headers = {}) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers }); res.end(JSON.stringify(obj)); };
    const body = async () => { let s = ''; for await (const ch of req) { s += ch; if (s.length > 1.5e6) throw new Error('grande'); } return s ? JSON.parse(s) : {}; };
    const u = session(req);
    const p = url.pathname;
    if (req.method === 'POST' && IDP_LOCK() && !['/api/login', '/api/logout', '/api/2fa/setup', '/api/2fa/enable'].includes(p))
      return send(503, { error: 'edición deshabilitada: falta aprobar el proveedor de identidad (decisión D-2)' });
    try {
      if (p === '/healthz') { try { db.prepare('SELECT 1').get(); return send(200, { ok: true }); } catch { return send(503, { ok: false }); } }
      if (p === '/api/data' && req.method === 'GET') {
        const raw = u ? null : rawSession(req);
        const dist = districtOf(url); if (!dist) return send(404, { error: 'distrito no existe' });
        const congs = q('SELECT id,name,color,kind,archived FROM congregations WHERE district=? ORDER BY id', dist.slug);
        return send(200, { needs2fa: raw ? { email: raw.email, name: raw.name } : null, me: u ? { mfa: !!u.totp, email: u.email, name: u.name, church: u.church, position: u.position, admin: !!u.admin && u.district === dist.slug || u.super === 1, super: u.super === 1, district: u.district, memberships: memberOf(u) } : null, today: today(), district: dist, congs, rev: revisionOf(dist.slug), items: publicItems(dist.slug) });
      }
      if (p === '/api/draft' && req.method === 'GET') { // borrador editable: solo quien puede editar; informa cambios sin publicar
        if (!u) return send(401, { error: 'sin sesión' });
        const dist = districtOf(url); if (!dist) return send(404, { error: 'distrito no existe' });
        const ids = q('SELECT id FROM congregations WHERE district=?', dist.slug).map((r) => r.id).filter((id) => canEdit(u, id));
        const items = ids.flatMap((id) => q('SELECT * FROM items WHERE deleted=0 AND c=?', id).map(parseItem));
        const pending = {};
        for (const id of ids) { const pub = one('SELECT snapshot FROM publications WHERE congregation=? ORDER BY rev DESC LIMIT 1', id);
          const now_ = JSON.stringify(projectItems(db, items.filter((i) => i.c === id)).map((i) => [i.key, i.ver, i.cover]).sort());
          const was = pub ? JSON.stringify(JSON.parse(pub.snapshot).map((i) => [i.key, i.ver, i.cover]).sort()) : '[]';
          pending[id] = now_ === was ? 0 : Math.max(1, Math.abs(items.filter((i) => i.c === id).length - (pub ? JSON.parse(pub.snapshot).length : 0)) || 1); }
        return send(200, { items, pending });
      }
      if (p === '/api/publish/revisions' && req.method === 'GET') {
        const c = Number(url.searchParams.get('congregation')); if (!u) return send(401, { error: 'sin sesión' }); if (!canEdit(u, c)) return send(403, { error: 'sin permiso' });
        return send(200, { revisions: q('SELECT rev,action,of_rev,actor,at,withdrawn FROM publications WHERE congregation=? ORDER BY rev', c) });
      }
      if (p === '/api/publish' && req.method === 'POST') {
        if (!u) return send(401, { error: 'sin sesión' });
        const b = await body(), c = Number(b.congregation), g = cong(c);
        if (!g) return send(404, { error: 'congregación no existe' });
        if (!canPublish(u, c)) return send(403, { error: 'sin permiso para publicar' });
        if (!['publish', 'revert', 'withdraw'].includes(b.action)) return send(400, { error: 'acción inválida' });
        const r = publishSnapshot(db, c, u.email, b.action, b.action === 'revert' ? Number(b.rev) : null, new Date(now()).toISOString());
        if (!r) return send(404, { error: 'revisión no existe' });
        log(u.email, { publish: 'Publicó', revert: 'Revirtió', withdraw: 'Retiró' }[b.action], `${g.name} · revisión ${r.rev}${b.action === 'revert' ? ' (de ' + b.rev + ')' : ''}`, g.district);
        return send(200, { rev: r.rev, id: r.id });
      }
      if (p === '/api/data' && req.method === 'POST') {
        if (!u) return send(401, { error: 'sin sesión' });
        const [code, out] = saveItem(u, await body()); return send(code, out);
      }
      if (p === '/api/login' && req.method === 'POST') {
        const lb = await body(); const { email, password, invite } = lb; const b0code = lb.code;
        const row = one('SELECT * FROM users WHERE email=?', String(email || '').toLowerCase());
        const tk = (req.socket.remoteAddress || '') + '|' + String(email || '').toLowerCase();
        if (throttled(tk)) return send(429, { error: 'demasiados intentos; espera 10 minutos' });
        const bad = () => { failed(tk); return send(401, { error: 'credenciales inválidas' }); };
        if (!row || row.status !== 'Activo') return bad();
        if (invite) { // activar invitación: una sola vez
          if (!row.invite || row.invite !== invite || !password || password.length < 10) return bad();
          run('UPDATE users SET pass=?, invite=NULL WHERE email=?', hash(password), row.email);
        } else if (!checkPass(String(password || ''), row.pass)) return bad();
        if (row.totp && !totpOk(row.totp, b0code, now())) return bad();
        const token = crypto.randomBytes(32).toString('hex');
        run('INSERT INTO sessions VALUES(?,?,?)', token, row.email, now() + 12 * 3600e3);
        log(row.email, 'Inició sesión', '');
        return send(200, { ok: true }, { 'set-cookie': `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200${process.env.NODE_ENV === 'production' ? '; Secure' : ''}` });
      }
      if (p === '/api/2fa/setup' && req.method === 'POST') { // requiere sesión (aunque aún sin 2FA)
        const r = rawSession(req); if (!r) return send(401, { error: 'sin sesión' });
        if (r.totp) return send(409, { error: 'ya activado' });
        const secret = newSecret(); run('UPDATE users SET totp_pending=? WHERE email=?', secret, r.email);
        return send(200, { secret, uri: `otpauth://totp/PastoralIA:${encodeURIComponent(r.email)}?secret=${secret}&issuer=PastoralIA` });
      }
      if (p === '/api/2fa/enable' && req.method === 'POST') {
        const r = rawSession(req); if (!r || !r.totp_pending) return send(401, { error: 'sin configuración pendiente' });
        const { code } = await body(); if (!totpOk(r.totp_pending, code, now())) return send(400, { error: 'código incorrecto' });
        run('UPDATE users SET totp=?, totp_pending=NULL WHERE email=?', r.totp_pending, r.email); log(r.email, 'Activó 2FA', ''); return send(200, { ok: true });
      }
      if (p === '/calendario.ics' || p === '/api/v1/agenda' || p === '/api/v1/congregaciones') { // integraciones de solo lectura (proyección pública)
        const dist = districtOf(url); if (!dist) return send(404, { error: 'distrito no existe' });
        const congs = q('SELECT id,name,kind,color FROM congregations WHERE district=? AND archived=0', dist.slug);
        const cors = { 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=300' };
        if (p === '/api/v1/congregaciones') return send(200, { distrito: dist.slug, congregaciones: congs }, cors);
        const ch = url.searchParams.get('iglesia'), ids = ch ? [Number(ch)] : congs.map((c) => c.id);
        const desde = url.searchParams.get('desde') || '0000-01-01', hasta = url.searchParams.get('hasta') || '9999-12-31';
        if (!validDate(desde.length === 10 ? desde : '') && desde !== '0000-01-01' || !validDate(hasta.length === 10 ? hasta : '') && hasta !== '9999-12-31') return send(400, { error: 'fechas inválidas (YYYY-MM-DD)' });
        const nm = Object.fromEntries(congs.map((c) => [c.id, c.name]));
        const rows = publicItems(dist.slug).filter((i) => ['talk', 'event'].includes(i.kind) && ids.includes(i.c) && i.date >= desde && i.date <= hasta).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
        if (p === '/api/v1/agenda') return send(200, { distrito: dist.slug, revision: revisionOf(dist.slug), actividades: rows.map((i) => ({ id: i.key, tipo: i.kind === 'talk' ? 'predicacion' : 'actividad', congregacion: nm[i.c], congregacion_id: i.c, fecha: i.date, hora: i.time || null, titulo: i.kind === 'talk' ? i.title || 'Predicación' : i.title, responsable: i.who, descripcion: i.desc, version: i.ver })) }, cors);
        const esc = (t) => String(t || '').replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');
        const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, '');
        const ev = rows.map((i) => {
          const d = i.date.replaceAll('-', ''), t = (i.time || '').replace(':', '');
          const hh = t ? Number(t.slice(0, 2)) : 0, end = t ? String((hh + 1) % 24).padStart(2, '0') + t.slice(2) : '';
          const dt = t ? [`DTSTART;TZID=America/Santiago:${d}T${t}00`, `DTEND;TZID=America/Santiago:${d}T${end}00`] : [`DTSTART;VALUE=DATE:${d}`];
          return ['BEGIN:VEVENT', `UID:${i.key}@pastoralia`, `DTSTAMP:${stamp}`, ...dt, `SUMMARY:${esc((i.kind === 'talk' ? i.who : i.title))}`, `LOCATION:${esc(nm[i.c])}`, `DESCRIPTION:${esc([i.kind === 'talk' ? i.title : i.who, i.desc].filter(Boolean).join(' — '))}`, 'END:VEVENT'].join('\r\n');
        });
        res.writeHead(200, { 'content-type': 'text/calendar; charset=utf-8', 'content-disposition': 'inline; filename="agenda.ics"', ...cors });
        return res.end(['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//PastoralIA//ES', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${esc(dist.name)}`, `X-PASTORALIA-REV:${revisionOf(dist.slug)}`, 'X-WR-TIMEZONE:America/Santiago', ...ev, 'END:VCALENDAR', ''].join('\r\n'));
      }
      if (p === '/informativo.pdf' && req.method === 'GET') {
        const from = url.searchParams.get('semana'), ch = url.searchParams.get('iglesia');
        if (!validDate(from)) return send(400, { error: 'semana inválida' });
        const mon = new Date(from + 'T12:00:00'); mon.setDate(mon.getDate() - ((mon.getDay() + 6) % 7)); const f = mon.toISOString().slice(0, 10);
        const e = new Date(mon); e.setDate(e.getDate() + 6); const t = e.toISOString().slice(0, 10);
        const dist = districtOf(url); if (!dist) return send(404, { error: 'distrito no existe' });
        const all = q('SELECT id,name FROM congregations WHERE district=? AND archived=0', dist.slug), nm = Object.fromEntries(all.map((r) => [r.id, r.name]));
        const cs = ch === null || ch === '' ? all.map((r) => r.id) : [Number(ch)]; if (cs.some((c) => !(c in nm))) return send(400, { error: 'iglesia inválida' });
        const rows = publicItems(dist.slug).filter((i) => ['talk', 'event'].includes(i.kind) && cs.includes(i.c) && i.date >= f && i.date <= t).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
        const lines = [`Semana ${f} al ${t} - ${cs.length === 1 ? nm[cs[0]] : dist.name} - revision ${revisionOf(dist.slug)}`, '', ...rows.map((i) => `${i.date} ${i.time || '--:--'}  ${i.kind === 'talk' ? i.who : i.title}  (${nm[i.c]})`)];
        if (!rows.length) lines.push('Sin predicaciones ni actividades esta semana.');
        res.writeHead(200, { 'content-type': 'application/pdf', 'content-disposition': `inline; filename="agenda-${f}.pdf"`, 'cache-control': 'no-store' });
        return res.end(makePdf('Agenda - ' + dist.name, lines));
      }
      if (p === '/api/logout' && req.method === 'POST') {
        const t = cookies(req).sid; if (t) run('DELETE FROM sessions WHERE token=?', t);
        return send(200, { ok: true }, { 'set-cookie': 'sid=; Max-Age=0; Path=/' });
      }
      if (p === '/api/admin') {
        if (!u || (!u.admin && !u.super)) return send(403, null);
        const scope = u.super === 1 ? (url.searchParams.get('distrito') || u.district) : u.district; // admin de distrito: solo el suyo
        if (req.method === 'POST') {
          const b = await body();
          if (b.restore) { const [c, o] = saveItem(u, b); return send(c, o); }
          if (b.action === 'district') { // solo plataforma
            if (u.super !== 1) return send(403, { error: 'solo administración de plataforma' });
            const slug = String(b.slug || '').toLowerCase();
            if (!/^[a-z0-9-]{3,40}$/.test(slug) || !b.name) return send(400, { error: 'slug/nombre inválido' });
            if (one('SELECT 1 FROM districts WHERE slug=?', slug)) return send(409, { error: 'ya existe' });
            run('INSERT INTO districts(slug,name,org) VALUES(?,?,?)', slug, String(b.name).slice(0, 100), String(b.org || '').slice(0, 100)); log(u.email, 'Creó distrito', slug); return send(200, { slug });
          }
          if (b.action === 'reset2fa') { // acción crítica: exige código TOTP vigente del administrador que la ejecuta (HU-09)
            const tgt = one('SELECT * FROM users WHERE email=?', String(b.email || '').toLowerCase());
            if (!tgt || (tgt.district !== scope && u.super !== 1)) return send(404, { error: 'usuario no existe' });
            if (!u.totp || !totpOk(u.totp, b.code, now())) return send(403, { error: 'verificación reciente requerida' });
            if (tgt.super === 1 && u.super !== 1) return send(403, { error: 'sin permiso' });
            const invite = crypto.randomBytes(9).toString('base64url');
            run('UPDATE users SET totp=NULL, totp_pending=NULL, pass=NULL, invite=?, ver=ver+1 WHERE email=?', invite, tgt.email); // no toca admin ni membresías
            run('DELETE FROM sessions WHERE email=?', tgt.email); log(u.email, 'Restableció 2FA', tgt.email, tgt.district);
            return send(200, { invite });
          }
          if (b.action === 'cong') { // crear / editar / archivar congregación (HU-10): el historial se conserva
            const name = String(b.name || '').trim().slice(0, 80), color = /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : '#3979dc', kind = b.kind === 'group' ? 'group' : 'church';
            if (!name) return send(400, { error: 'nombre requerido' });
            if (b.id === undefined || b.id === null) { const r = run('INSERT INTO congregations(district,name,color,kind) VALUES(?,?,?,?)', scope, name, color, kind); log(u.email, 'Creó congregación', name); return send(200, { id: Number(r.lastInsertRowid) }); }
            const g = cong(b.id); if (!g || g.district !== scope) return send(404, { error: 'no existe' });
            run('UPDATE congregations SET name=?,color=?,kind=?,archived=? WHERE id=?', name, color, kind, b.archived ? 1 : 0, g.id); if (b.archived && !g.archived) publishSnapshot(db, g.id, u.email, 'withdraw', null, new Date(now()).toISOString()); // archivar retira lo público con el mismo contrato
            log(u.email, b.archived ? 'Archivó congregación' : 'Editó congregación', name, scope); return send(200, {});
          }
          const email = String(b.email || '').toLowerCase();
          if (!/^\S+@\S+\.\S+$/.test(email) || !['Activo', 'Suspendido', 'Revocado'].includes(b.status)) return send(400, { error: 'datos inválidos' });
          const ids = [...new Set((b.congregations || []).map(Number))];
          if (ids.some((id) => { const g = cong(id); return !g || g.district !== scope; })) return send(400, { error: 'congregación fuera del distrito' });
          const cur = one('SELECT * FROM users WHERE email=?', email);
          if (cur && cur.district !== scope) return send(403, { error: 'usuario de otro distrito' });
          if (cur && cur.ver !== b.ver) return send(409, { error: 'cambió' });
          const makeAdmin = b.admin ? 1 : 0, pos = makeAdmin ? 'Administrador' : (cong(ids[0])?.kind === 'group' ? 'Director de grupo' : 'Anciano');
          if (cur && cur.email === u.email && !makeAdmin && u.super !== 1) return send(400, { error: 'no puedes quitarte tu propio rol de administrador' });
          let invite;
          if (!cur) { invite = crypto.randomBytes(9).toString('base64url');
            run('INSERT INTO users(email,name,church,position,status,admin,invite,district) VALUES(?,?,?,?,?,?,?,?)', email, b.name, ids[0] ?? null, pos, b.status, makeAdmin, invite, scope); log(u.email, 'Invitó', email); }
          else { run('UPDATE users SET name=?,church=?,position=?,status=?,admin=?,ver=ver+1 WHERE email=?', b.name, ids[0] ?? null, pos, b.status, makeAdmin, email); log(u.email, 'Cambió acceso', email); }
          run('DELETE FROM memberships WHERE email=?', email);
          const role = ['coordinador', 'publicador', 'pastor'].includes(b.role) ? b.role : 'coordinador';
          for (const id of ids) run('INSERT INTO memberships(email,congregation,role) VALUES(?,?,?)', email, id, role);
          if (b.status !== 'Activo') run('DELETE FROM sessions WHERE email=?', email); // revoca sesiones
          return send(200, invite ? { invite } : {});
        }
        return send(200, {
          district: scope,
          districts: u.super === 1 ? q('SELECT * FROM districts') : undefined,
          congregations: q('SELECT * FROM congregations WHERE district=? ORDER BY id', scope),
          users: q('SELECT email,name,church,position,status,ver,admin,super FROM users WHERE district=?', scope).map((r) => ({ ...r, congregations: memberOf(r) })),
          history: q('SELECT * FROM history WHERE district=? ORDER BY id DESC LIMIT 100', scope),
          trash: q('SELECT * FROM items WHERE deleted=1 AND (c IS NULL OR c IN (SELECT id FROM congregations WHERE district=?))', scope).map((r) => ({ ...parseItem(r), label: `${r.kind} · ${r.title || r.who} ${r.date || ''}` })),
        });
      }
      if (p === '/api/pastoral') { // agenda privada: solo del propio usuario
        if (!u) return send(403, null);
        if (req.method === 'GET') return send(200, q('SELECT * FROM pastoral WHERE owner=? ORDER BY date,time', u.email).map((r) => ({ ...r, done: !!r.done })));
        const b = await body();
        if (b.remove) { run('DELETE FROM pastoral WHERE id=? AND owner=? AND ver=?', b.id, u.email, b.ver); return send(200, {}); }
        if (!validDate(b.date) || !validTime(b.time) || !b.title) return send(400, { error: 'datos inválidos' });
        const mine = q('SELECT * FROM pastoral WHERE owner=? AND id<>?', u.email, b.id || -1);
        const clash = mine.filter((m) => conflict(m, b)).map((m) => m.title);
        const vals = [b.category, b.title, b.date, b.endDate || b.date, b.time || '', b.finish || '', b.c ?? -1, b.place || '', b.notes || '', b.done ? 1 : 0];
        if (b.id) { const r = db.prepare('UPDATE pastoral SET category=?,title=?,date=?,"endDate"=?,time=?,finish=?,c=?,place=?,notes=?,done=?,ver=ver+1 WHERE id=? AND owner=? AND ver=?').run(...vals, b.id, u.email, b.ver);
          if (!r.changes) return send(409, { error: 'cambió' }); }
        else run('INSERT INTO pastoral(category,title,date,"endDate",time,finish,c,place,notes,done,owner) VALUES(?,?,?,?,?,?,?,?,?,?,?)', ...vals, u.email);
        return send(200, { clash });
      }
      // estáticos
      const file = p === '/' ? '/index.html' : p;
      const full = path.normalize(path.join(ROOT, 'public', file));
      if (!full.startsWith(path.join(ROOT, 'public')) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) { res.writeHead(404); return res.end('no encontrado'); }
      const ct = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' }[path.extname(full)] || 'application/octet-stream';
      res.writeHead(200, { 'content-type': ct, 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'" }); return res.end(fs.readFileSync(full));
    } catch (e) { return send(400, { error: 'solicitud inválida' }); }
  }
  return http.createServer(handle);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3000);
  const db0 = openDb();
  // Primer arranque: crea el administrador de plataforma si no hay usuarios (correo e invitación por variables de entorno)
  const be = process.env.BOOTSTRAP_ADMIN_EMAIL, bi = process.env.BOOTSTRAP_ADMIN_INVITE;
  if (be && bi && !db0.prepare('SELECT 1 FROM users').get())
    db0.prepare("INSERT INTO users(email,name,church,position,status,admin,super,invite,district) VALUES(?,?,?,?,?,1,1,?,'valdivia-sur')").run(be.toLowerCase(), 'Administrador', null, 'Administrador', 'Activo', bi);
  createApp(db0).listen(port, '0.0.0.0', () => console.log(`PastoralIA en http://localhost:${port}`));
}
