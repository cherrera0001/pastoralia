// Núcleo de dominio: permisos, proyección/publicación, registros de agenda y flujo de reemplazo. Sin HTTP.
import crypto from 'node:crypto';

export const KINDS = new Set(['talk', 'shift', 'event', 'elder', 'board', 'reception']);
export const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const validDate = (s) => { if (typeof s !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(s)) return false; const d = new Date(s); return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s); };
export const validTime = (s) => !s || /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const H = 3600e3;
export const POLICY = { assignHours: 48, escalateHours: 24, sessionHours: 12, inviteDays: 7, reauthMinutes: 15 };
const iso = (ms) => new Date(ms).toISOString();

export const toItem = (r) => ({
  kind: r.kind, key: r.id, c: r.congregation_id, date: r.date, end: r.end_date || r.date, time: r.time, title: r.title, who: r.who,
  ref: r.ref_item_id || '', desc: r.description, ministries: r.ministries || [], team: r.team || [], phone: r.phone, photo: r.photo,
  publishPhone: r.publish_phone, publishPhoto: r.publish_photo, phoneBy: r.phone_decided_by, photoBy: r.photo_decided_by,
  ver: r.version, deleted: !!r.deleted_at,
});

export function createCore(db, { now = () => Date.now() } = {}) {
  const one = async (sql, p) => (await db.query(sql, p))[0] || null;

  // ---------- auditoría ----------
  const audit = (actor, action, label, districtId, d = db) =>
    d.query('INSERT INTO audit_event(at,actor_id,actor_label,district_id,action,label) VALUES($1,$2,$3,$4,$5,$6)',
      [iso(now()), actor?.id ?? null, actor?.email ?? 'sistema', districtId ?? actor?.district_id ?? null, action, label]);

  // ---------- permisos (denegación por defecto) ----------
  const cong = async (id, d = db) => (id === null || id === undefined || !Number.isInteger(Number(id)) ? null : (await d.query('SELECT * FROM congregation WHERE id=$1', [Number(id)]))[0] || null);
  const hasRole = async (u, cid, roles) => !!(await one('SELECT 1 x FROM membership WHERE user_id=$1 AND congregation_id=$2 AND role = ANY($3)', [u.id, cid, roles]));
  async function canEdit(u, cid) {
    if (!u) return false; if (u.is_super) return true;
    const g = await cong(cid); if (!g || g.district_id !== u.district_id) return false;
    return u.is_admin || hasRole(u, cid, ['coordinador', 'publicador']);
  }
  async function canPublish(u, cid) {
    if (!u) return false; if (u.is_super) return true;
    const g = await cong(cid); if (!g || g.district_id !== u.district_id) return false;
    return u.is_admin || hasRole(u, cid, ['publicador']);
  }
  async function isPastor(u, cid) {
    if (!u) return false; if (u.is_super) return true;
    const g = await cong(cid); if (!g || g.district_id !== u.district_id) return false;
    return u.is_admin || hasRole(u, cid, ['pastor']);
  }

  // ---------- proyección y publicación ----------
  async function coverMap(ids, d = db) {
    if (!ids.length) return {};
    const out = {};
    for (const r of await d.query("SELECT item_id, status FROM assignment WHERE item_id = ANY($1) AND status IN ('aceptada','propuesta')", [ids])) out[r.item_id] = r.status === 'aceptada' ? 'confirmada' : (out[r.item_id] === 'confirmada' ? 'confirmada' : 'pendiente');
    for (const r of await d.query("SELECT item_id FROM replacement_case WHERE item_id = ANY($1) AND status IN ('abierto','sin_cobertura')", [ids])) if (!out[r.item_id]) out[r.item_id] = 'sin_cubrir';
    return out;
  }
  // Contacto: bandera activa Y decisión registrada. Teléfonos de recepción jamás.
  async function project(items, d = db) {
    const covers = await coverMap(items.filter((i) => ['talk', 'shift', 'event'].includes(i.kind)).map((i) => i.key), d);
    const elders = new Map(items.filter((i) => i.kind === 'elder').flatMap((e) => [[e.key, e], [e.who, e]]));
    const okPhone = (e) => !!e && e.publishPhone && !!e.phoneBy, okPhoto = (e) => !!e && e.publishPhoto && !!e.photoBy;
    return items.map((i) => {
      const pub = { ...i };
      for (const k of ['deleted', 'publishPhone', 'publishPhoto', 'phoneBy', 'photoBy']) delete pub[k];
      if (i.kind === 'elder') { pub.who = i.who || i.title; pub.phone = okPhone(i) ? i.phone : ''; pub.photo = okPhoto(i) ? i.photo : ''; }
      else if (i.kind === 'shift') { const e = elders.get(i.ref) || elders.get(i.who); pub.phone = okPhone(e) ? e.phone : ''; pub.photo = okPhoto(e) ? e.photo : ''; }
      else { pub.phone = ''; pub.photo = ''; }
      if (i.kind === 'reception') pub.team = i.team.map(({ role, name }) => ({ role, name }));
      if (covers[i.key] !== undefined || ['talk', 'shift', 'event'].includes(i.kind)) pub.cover = covers[i.key] ?? null;
      return pub;
    });
  }
  const liveItems = async (cid, d = db) => (await d.query('SELECT * FROM agenda_item WHERE congregation_id=$1 AND deleted_at IS NULL ORDER BY date, time', [cid])).map(toItem);

  // Publicar / revertir / retirar: SIEMPRE agrega una revisión.
  async function publishSnapshot(cid, actor, action, ofRev = null) {
    return db.tx(async (t) => {
      const last = (await t.query('SELECT COALESCE(MAX(rev),0)::int r FROM publication WHERE congregation_id=$1', [cid]))[0].r;
      let snapshot, withdrawn = false;
      if (action === 'withdraw') { snapshot = []; withdrawn = true; }
      else if (action === 'revert') {
        const old = (await t.query('SELECT snapshot, withdrawn FROM publication WHERE congregation_id=$1 AND rev=$2', [cid, ofRev]))[0];
        if (!old) return null; snapshot = old.snapshot; withdrawn = old.withdrawn;
      } else snapshot = await project(await liveItems(cid, t), t);
      const r = (await t.query('INSERT INTO publication(congregation_id,rev,action,of_rev,actor_id,at,withdrawn,snapshot) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
        [cid, last + 1, action, ofRev, actor?.id ?? null, iso(now()), withdrawn, JSON.stringify(snapshot)]))[0];
      return { rev: last + 1, id: r.id };
    });
  }
  async function publicItems(districtId) {
    const rows = await db.query(`SELECT p.snapshot FROM publication p JOIN congregation g ON g.id=p.congregation_id
      WHERE g.district_id=$1 AND p.rev=(SELECT MAX(rev) FROM publication WHERE congregation_id=p.congregation_id)`, [districtId]);
    return rows.flatMap((r) => r.snapshot);
  }
  const revisionOf = async (districtId) => (await one('SELECT COALESCE(MAX(p.id),0)::int m FROM publication p JOIN congregation g ON g.id=p.congregation_id WHERE g.district_id=$1', [districtId])).m;

  // ---------- registros de agenda (borrador) ----------
  async function saveItem(u, b) {
    if (b && b.key && (b.remove || b.restore)) {
      const cur = await one('SELECT * FROM agenda_item WHERE id=$1', [UUID.test(b.key) ? b.key : '00000000-0000-0000-0000-000000000000']);
      if (!cur) return [404, { error: 'no existe' }];
      if (!(await canEdit(u, cur.congregation_id))) return [403, { error: 'sin permiso' }];
      const g = await cong(cur.congregation_id), label = `${cur.kind} · ${cur.title || cur.who || ''} ${cur.date || ''}`.trim();
      if (b.remove) {
        const r = await db.query('UPDATE agenda_item SET deleted_at=$1, version=version+1, updated_at=$1 WHERE id=$2 AND version=$3 AND deleted_at IS NULL RETURNING id', [iso(now()), cur.id, b.ver]);
        if (!r.length) return [409, { error: 'registro cambió; actualiza' }];
        await audit(u, 'Eliminó', label, g.district_id);
      } else { await db.query('UPDATE agenda_item SET deleted_at=NULL, version=version+1 WHERE id=$1', [cur.id]); await audit(u, 'Recuperó', label, g.district_id); }
      return [200, { ok: true }];
    }
    if (!b || !KINDS.has(b.kind)) return [400, { error: 'kind inválido' }];
    const c = b.c === null || b.c === undefined ? null : Number(b.c);
    const g = await cong(c);
    if (!g) return [400, { error: 'congregación inválida' }];
    if (g.archived && !b.key) return [400, { error: 'congregación archivada' }];
    if (!(await canEdit(u, c))) return [403, { error: 'sin permiso para esta congregación' }];
    if (!['elder', 'board'].includes(b.kind) && !validDate(b.date)) return [400, { error: 'fecha inválida' }];
    if (b.end && (!validDate(b.end) || b.end < b.date)) return [400, { error: 'fecha de término inválida' }];
    if (!validTime(b.time)) return [400, { error: 'hora inválida' }];
    const label = `${b.kind} · ${b.title || b.who || ''} ${b.date || ''}`.trim();
    const ref = UUID.test(b.ref || '') && (await one('SELECT 1 x FROM agenda_item WHERE id=$1 AND congregation_id=$2', [b.ref, c])) ? b.ref : null;
    const f = [String(b.title || '').slice(0, 160), String(b.who || '').slice(0, 160), String(b.desc || '').slice(0, 2000), b.ministries || [], JSON.stringify(b.team || []),
      String(b.phone || '').slice(0, 30), String(b.photo || '').slice(0, 300000), b.publishPhone === true, b.publishPhoto === true];
    if (!b.key) {
      const r = await one(`INSERT INTO agenda_item(congregation_id,kind,date,end_date,time,title,who,description,ministries,team,phone,photo,publish_phone,publish_photo,ref_item_id,phone_decided_by,photo_decided_by,updated_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING id`,
        [c, b.kind, b.date || null, b.end || b.date || null, b.time || '', ...f, ref, f[7] ? u.id : null, f[8] ? u.id : null, iso(now())]);
      await audit(u, 'Creó', label, g.district_id); return [200, { key: r.id, ver: 1 }];
    }
    const cur = await one('SELECT * FROM agenda_item WHERE id=$1', [UUID.test(b.key) ? b.key : '00000000-0000-0000-0000-000000000000']);
    if (!cur) return [404, { error: 'no existe' }];
    if (!(await canEdit(u, cur.congregation_id))) return [403, { error: 'sin permiso' }];
    const phoneBy = f[7] ? (cur.publish_phone && cur.phone_decided_by ? cur.phone_decided_by : u.id) : null;
    const photoBy = f[8] ? (cur.publish_photo && cur.photo_decided_by ? cur.photo_decided_by : u.id) : null;
    const r = await db.query(`UPDATE agenda_item SET congregation_id=$1,date=$2,end_date=$3,time=$4,title=$5,who=$6,description=$7,ministries=$8,team=$9,phone=$10,photo=$11,
      publish_phone=$12,publish_photo=$13,ref_item_id=$14,phone_decided_by=$15,photo_decided_by=$16,version=version+1,updated_at=$17 WHERE id=$18 AND version=$19 RETURNING version`,
      [c, b.date || null, b.end || b.date || null, b.time || '', ...f, ref, phoneBy, photoBy, iso(now()), cur.id, b.ver]);
    if (!r.length) return [409, { error: 'registro cambió; actualiza' }];
    await audit(u, 'Editó', label, g.district_id); return [200, { ok: true, ver: r[0].version }];
  }

  // ---------- flujo de reemplazo ----------
  const itemLabel = (i) => `${i.title || i.who || i.kind} ${i.date || ''}`.trim();
  const getItem = (id) => (UUID.test(id || '') ? one('SELECT * FROM agenda_item WHERE id=$1 AND deleted_at IS NULL', [id]) : null);

  async function assign(u, itemId, assigneeEmail, caseId = null) {
    const it = await getItem(itemId); if (!it) return [404, { error: 'registro no existe' }];
    if (!['talk', 'shift', 'event'].includes(it.kind)) return [400, { error: 'este tipo no se asigna' }];
    if (!(await canEdit(u, it.congregation_id))) return [403, { error: 'sin permiso' }];
    const g = await cong(it.congregation_id);
    const a = await one("SELECT * FROM app_user WHERE lower(email)=lower($1) AND status='Activo' AND district_id=$2", [String(assigneeEmail || ''), g.district_id]);
    if (!a) return [400, { error: 'responsable no existe en este distrito' }];
    if (await one("SELECT 1 x FROM assignment WHERE item_id=$1 AND status='aceptada'", [it.id])) return [409, { error: 'ya hay un responsable confirmado: usa renuncia o caso de reemplazo' }];
    try {
      const r = await db.tx(async (t) => {
        const row = (await t.query('INSERT INTO assignment(item_id,congregation_id,assignee_id,due_at,case_id,created_by,created_at) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id',
          [it.id, it.congregation_id, a.id, iso(now() + POLICY.assignHours * H), caseId, u.id, iso(now())]))[0];
        await audit(u, caseId ? 'Propuso reemplazo' : 'Asignó', `${itemLabel(it)} → ${a.email}`, g.district_id, t);
        return row;
      });
      return [200, { id: r.id }];
    } catch (e) { if (e.code === '23505' || /unique/i.test(e.message)) return [409, { error: 'ya hay una propuesta pendiente para este registro' }]; throw e; }
  }

  async function ensureCase(t, it, openedBy) {
    const open = (await t.query("SELECT * FROM replacement_case WHERE item_id=$1 AND status='abierto'", [it.id]))[0];
    if (open) return open;
    const rows = await t.query("INSERT INTO replacement_case(item_id,congregation_id,opened_by,opened_at,escalate_at) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING *",
      [it.id, it.congregation_id, openedBy?.id ?? null, iso(now()), iso(now() + POLICY.escalateHours * H)]);
    return rows[0] || (await t.query("SELECT * FROM replacement_case WHERE item_id=$1 AND status='abierto'", [it.id]))[0];
  }

  // El responsable acepta o rechaza SU asignación. Idempotente: repetir no duplica casos ni avisos.
  async function respond(u, id, accept) {
    const a = await one('SELECT * FROM assignment WHERE id=$1', [Number(id) || 0]);
    if (!a || a.assignee_id !== u.id) return [a ? 403 : 404, { error: a ? 'solo el responsable puede responder' : 'no existe' }];
    const it = await one('SELECT * FROM agenda_item WHERE id=$1', [a.item_id]), g = await cong(a.congregation_id);
    try {
      return await db.tx(async (t) => {
        const cur = (await t.query('SELECT * FROM assignment WHERE id=$1 FOR UPDATE', [a.id]).catch(() => t.query('SELECT * FROM assignment WHERE id=$1', [a.id])))[0];
        if (accept) {
          if (cur.status === 'aceptada') return [200, { ok: true, repeated: true }];
          if (cur.status !== 'propuesta' || new Date(cur.due_at).getTime() < now()) return [409, { error: 'la propuesta ya no está vigente' }];
          await t.query("UPDATE assignment SET status='aceptada', version=version+1 WHERE id=$1", [cur.id]);
          await t.query('UPDATE agenda_item SET who=$1, version=version+1, updated_at=$2 WHERE id=$3', [u.name, iso(now()), it.id]);
          await t.query("UPDATE replacement_case SET status='resuelto', version=version+1 WHERE item_id=$1 AND status IN ('abierto','sin_cobertura')", [it.id]);
          await t.query("UPDATE exception_alert SET status='atendida', resolved_by=NULL WHERE case_id IN (SELECT id FROM replacement_case WHERE item_id=$1) AND status='abierta'", [it.id]);
          await audit(u, 'Aceptó asignación', itemLabel(it), g.district_id, t);
          return [200, { ok: true }];
        }
        if (cur.status === 'rechazada') return [200, { ok: true, repeated: true }];
        if (!['propuesta', 'aceptada'].includes(cur.status)) return [409, { error: 'la propuesta ya no está vigente' }];
        const resign = cur.status === 'aceptada';
        await t.query("UPDATE assignment SET status='rechazada', version=version+1 WHERE id=$1", [cur.id]);
        if (it.who) await t.query("UPDATE agenda_item SET who='', version=version+1, updated_at=$1 WHERE id=$2", [iso(now()), it.id]); // renuncia/rechazo: queda sin cobertura (no hay otro confirmado)
        await ensureCase(t, it, u); // el motivo NO se guarda
        await audit(u, resign ? 'Renunció a asignación' : 'Rechazó asignación', itemLabel(it), g.district_id, t);
        return [200, { ok: true }];
      });
    } catch (e) { if (e.code === '23505') return [409, { error: 'ya hay un responsable confirmado' }]; throw e; }
  }

  async function propose(u, caseId, assigneeEmail) {
    const c = await one('SELECT * FROM replacement_case WHERE id=$1', [Number(caseId) || 0]);
    if (!c) return [404, { error: 'caso no existe' }];
    if (!(await canEdit(u, c.congregation_id))) return [403, { error: 'sin permiso' }];
    if (c.status === 'resuelto') return [409, { error: 'el caso ya está resuelto' }];
    const r = await assign(u, c.item_id, assigneeEmail, c.id);
    if (r[0] === 200 && c.status === 'sin_cobertura') // reabrir: vuelve a correr el plazo
      await db.query("UPDATE replacement_case SET status='abierto', escalate_at=$1, version=version+1 WHERE id=$2", [iso(now() + POLICY.escalateHours * H), c.id]);
    return r;
  }

  // Vencimientos y escalamiento. Idempotente: se puede invocar en cada lectura.
  async function sweep() {
    await db.tx(async (t) => {
      const t0 = iso(now());
      for (const a of await t.query("SELECT * FROM assignment WHERE status='propuesta' AND due_at < $1", [t0])) {
        await t.query("UPDATE assignment SET status='vencida', version=version+1 WHERE id=$1", [a.id]);
        const it = (await t.query('SELECT * FROM agenda_item WHERE id=$1', [a.item_id]))[0], g = await cong(a.congregation_id, t);
        await audit(null, 'Venció asignación', itemLabel(it), g.district_id, t);
        await ensureCase(t, it, null);
      }
      for (const c of await t.query("SELECT * FROM replacement_case WHERE status='abierto' AND escalate_at < $1", [t0])) {
        if ((await t.query("SELECT 1 x FROM assignment WHERE item_id=$1 AND status='propuesta'", [c.item_id])).length) continue; // hay gestión en curso
        await t.query("UPDATE replacement_case SET status='sin_cobertura', version=version+1 WHERE id=$1", [c.id]);
        const ins = await t.query("INSERT INTO exception_alert(case_id,congregation_id,reason,created_at) VALUES($1,$2,'sin_cobertura',$3) ON CONFLICT (case_id) DO NOTHING RETURNING id", [c.id, c.congregation_id, t0]);
        if (ins.length) { const it = (await t.query('SELECT * FROM agenda_item WHERE id=$1', [c.item_id]))[0]; await audit(null, 'Escaló excepción', itemLabel(it), (await cong(c.congregation_id, t)).district_id, t); }
      }
    });
  }

  const itemBrief = (r) => ({ key: r.item_id, title: r.title, who: r.who, date: r.date, time: r.time, kind: r.kind });
  async function myAssignments(u) {
    await sweep();
    return (await db.query(`SELECT a.id,a.status,a.due_at,a.case_id,i.id item_id,i.title,i.who,i.date,i.time,i.kind,g.name congregation
      FROM assignment a JOIN agenda_item i ON i.id=a.item_id JOIN congregation g ON g.id=a.congregation_id WHERE a.assignee_id=$1 ORDER BY a.id DESC`, [u.id]))
      .map((r) => ({ id: r.id, status: r.status, due: r.due_at, caseId: r.case_id, congregation: r.congregation, item: itemBrief(r) })); // sin descripción ni notas
  }
  async function casesFor(u) {
    await sweep();
    const all = await db.query(`SELECT c.*, i.title,i.who,i.date,i.time,i.kind, g.name congregation FROM replacement_case c JOIN agenda_item i ON i.id=c.item_id JOIN congregation g ON g.id=c.congregation_id ORDER BY c.id DESC`);
    const out = [];
    for (const c of all) {
      if (!(await canEdit(u, c.congregation_id))) continue;
      const proposals = (await db.query('SELECT a.id,a.status,a.due_at,u.name assignee FROM assignment a JOIN app_user u ON u.id=a.assignee_id WHERE a.item_id=$1 ORDER BY a.id', [c.item_id]))
        .map((p) => ({ id: p.id, status: p.status, due: p.due_at, assignee: p.assignee }));
      out.push({ id: c.id, status: c.status, congregation: c.congregation, congregationId: c.congregation_id, item: itemBrief(c), proposals, escalateAt: c.escalate_at });
    }
    return out;
  }
  async function exceptionsFor(u) {
    await sweep();
    const rows = await db.query(`SELECT e.id,e.reason,e.status,e.created_at,e.congregation_id,c.id case_id, c.item_id,i.title,i.who,i.date,i.time,i.kind,g.name congregation
      FROM exception_alert e JOIN replacement_case c ON c.id=e.case_id JOIN agenda_item i ON i.id=c.item_id JOIN congregation g ON g.id=e.congregation_id WHERE e.status='abierta' ORDER BY e.id`);
    const out = [];
    for (const r of rows) if (await isPastor(u, r.congregation_id)) out.push({ id: r.id, reason: r.reason, congregation: r.congregation, caseId: r.case_id, item: itemBrief(r), nextAction: 'Definir quién cubre o autorizar el cambio', since: r.created_at });
    return out;
  }
  async function resolveException(u, id) {
    const e = await one('SELECT * FROM exception_alert WHERE id=$1', [Number(id) || 0]);
    if (!e) return [404, { error: 'no existe' }];
    if (!(await isPastor(u, e.congregation_id))) return [403, { error: 'sin permiso' }];
    await db.query("UPDATE exception_alert SET status='atendida', resolved_by=$1 WHERE id=$2", [u.id, e.id]);
    await audit(u, 'Atendió excepción', `caso ${e.case_id}`, (await cong(e.congregation_id)).district_id);
    return [200, { ok: true }];
  }

  // ---------- accesos (HU-ACCESOS) ----------
  const isFresh = (u) => !!u.auth_at && now() - new Date(u.auth_at).getTime() <= POLICY.reauthMinutes * 60e3; // verificación reciente para acciones críticas
  const accessState = (r) => (r.status === 'Pendiente' ? (new Date(r.invite_expires_at).getTime() < now() ? 'expirado' : 'pendiente') : r.status === 'Activo' ? 'activo' : 'revocado');
  async function accessOp(u, scope, b) {
    const email = String(b.email || '').trim().toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(email)) return [400, { error: 'correo inválido' }];
    const ids = [...new Set((b.congregations || []).map(Number))];
    for (const id of ids) { const g = await cong(id); if (!g || g.district_id !== scope.id) return [400, { error: 'congregación fuera del distrito' }]; } // nadie concede fuera de su distrito
    const role = ['coordinador', 'publicador', 'pastor'].includes(b.role) ? b.role : 'coordinador';
    const names = async (list) => (list.length ? (await db.query('SELECT name FROM congregation WHERE id = ANY($1) ORDER BY id', [list])).map((r) => r.name).join(', ') : 'ninguna');
    const cur = await one('SELECT * FROM app_user WHERE lower(email)=$1', [email]);
    const expiry = () => iso(now() + POLICY.inviteDays * 24 * H);
    const otherAdmins = async (id) => (await one("SELECT COUNT(*)::int n FROM app_user WHERE district_id=$1 AND is_admin AND status='Activo' AND id<>$2", [scope.id, id])).n;
    const setMembership = async (t, id) => { await t.query('DELETE FROM membership WHERE user_id=$1', [id]); for (const cid of ids) await t.query('INSERT INTO membership(user_id,congregation_id,role) VALUES($1,$2,$3)', [id, cid, role]); };
    if (b.op === 'invite') {
      if (cur) return [409, { error: 'ese correo ya está registrado' }];
      if (!String(b.name || '').trim()) return [400, { error: 'nombre requerido' }];
      if (!b.admin && !ids.length) return [400, { error: 'elige al menos una congregación' }];
      const nm = await names(ids); // se calcula ANTES de abrir la transacción (una sola conexión)
      await db.tx(async (t) => {
        const id = (await t.query("INSERT INTO app_user(district_id,email,name,status,is_admin,invited_by,invited_at,invite_expires_at) VALUES($1,$2,$3,'Pendiente',$4,$5,$6,$7) RETURNING id", [scope.id, email, String(b.name).trim().slice(0, 100), !!b.admin, u.id, iso(now()), expiry()]))[0].id;
        await setMembership(t, id);
        await audit(u, 'Invitó', `${email} · ${b.admin ? 'administrador' : role} · ${nm}`, scope.id, t);
      });
      return [200, { ok: true, state: 'pendiente' }];
    }
    if (!cur || cur.district_id !== scope.id) return [404, { error: 'usuario no existe' }];
    if (cur.is_super && !u.is_super) return [403, { error: 'sin permiso sobre cuentas de plataforma' }];
    if (b.op === 'update') {
      if (!['Pendiente', 'Activo'].includes(cur.status)) return [409, { error: 'reactiva o reinvita antes de editar' }];
      if (b.ver !== undefined && b.ver !== cur.version) return [409, { error: 'cambió; actualiza' }];
      if (cur.is_admin && !b.admin && cur.status === 'Activo' && !(await otherAdmins(cur.id))) return [409, { error: 'el distrito debe conservar al menos un administrador activo' }];
      const before = (await db.query('SELECT congregation_id id, role FROM membership WHERE user_id=$1 ORDER BY 1', [cur.id])); const bIds = before.map((x) => x.id), bRole = before[0]?.role || '—';
      const newName = String(b.name || cur.name).trim().slice(0, 100), same = JSON.stringify(bIds) === JSON.stringify([...ids].sort((x, y) => x - y)) && bRole === (ids.length ? role : '—') && cur.is_admin === !!b.admin && newName === cur.name;
      if (same) return [200, { ok: true, unchanged: true }];
      const ch0 = JSON.stringify(bIds) !== JSON.stringify([...ids].sort((x, y) => x - y)) ? `congregaciones ${await names(bIds)} → ${await names(ids)}` : null;
      await db.tx(async (t) => {
        await t.query('UPDATE app_user SET name=$1,is_admin=$2,version=version+1 WHERE id=$3', [newName, !!b.admin, cur.id]); await setMembership(t, cur.id);
        const ch = [bRole !== (ids.length ? role : '—') ? `rol ${bRole} → ${ids.length ? role : '—'}` : null, ch0, cur.is_admin !== !!b.admin ? `administrador ${cur.is_admin ? 'sí' : 'no'} → ${b.admin ? 'sí' : 'no'}` : null].filter(Boolean).join('; ');
        await audit(u, 'Cambió rol o alcance', `${email}: ${ch || 'datos'}`, scope.id, t);
      });
      return [200, { ok: true }];
    }
    if (b.op === 'resend') {
      if (cur.status !== 'Pendiente') return [409, { error: 'solo se reenvían invitaciones pendientes o expiradas' }];
      await db.query('UPDATE app_user SET invite_expires_at=$1, invited_at=$2, invited_by=$3, version=version+1 WHERE id=$4', [expiry(), iso(now()), u.id, cur.id]);
      await audit(u, 'Reenvió invitación', email, scope.id); return [200, { ok: true, state: 'pendiente' }];
    }
    if (b.op === 'cancel') {
      if (cur.status !== 'Pendiente') return [409, { error: 'solo se cancelan invitaciones pendientes' }];
      await db.query("UPDATE app_user SET status='Revocado', revoked_by=$1, revoked_at=$2, version=version+1 WHERE id=$3", [u.id, iso(now()), cur.id]);
      await audit(u, 'Canceló invitación', email, scope.id); return [200, { ok: true, state: 'revocado' }];
    }
    if (b.op === 'revoke') {
      if (cur.status !== 'Activo') return [409, { error: 'el acceso no está activo' }];
      if (cur.is_admin && !(await otherAdmins(cur.id))) return [409, { error: 'el distrito debe conservar al menos un administrador activo' }];
      await db.tx(async (t) => {
        await t.query("UPDATE app_user SET status='Revocado', revoked_by=$1, revoked_at=$2, version=version+1 WHERE id=$3", [u.id, iso(now()), cur.id]);
        await t.query('DELETE FROM session WHERE user_id=$1', [cur.id]); // corta incluso la sesión ya abierta
        await audit(u, 'Revocó acceso', email, scope.id, t);
      });
      return [200, { ok: true, state: 'revocado' }];
    }
    if (b.op === 'reactivate') {
      if (!['Revocado', 'Suspendido'].includes(cur.status)) return [409, { error: 'el acceso no está revocado' }];
      await db.query("UPDATE app_user SET status='Pendiente', invited_by=$1, invited_at=$2, invite_expires_at=$3, revoked_by=NULL, revoked_at=NULL, version=version+1 WHERE id=$4", [u.id, iso(now()), expiry(), cur.id]);
      await audit(u, 'Reinvitó', email, scope.id); return [200, { ok: true, state: 'pendiente' }];
    }
    return [400, { error: 'operación desconocida' }];
  }

  return { isFresh, accessState, accessOp, db, now, one, audit, cong, canEdit, canPublish, isPastor, project, liveItems, publishSnapshot, publicItems, revisionOf, saveItem,
    assign, respond, propose, sweep, myAssignments, casesFor, exceptionsFor, resolveException, getItem };
}
