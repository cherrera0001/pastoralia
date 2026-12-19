// HTTP: rutas, sesión por cookie, CSRF y canales de lectura pública (JSON, ICS, PDF). La lógica de negocio vive en core.mjs.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCore, validDate, validTime, POLICY, toItem } from './core.mjs';
import { createAuth } from './auth.mjs';
import { makePdf } from './pdf.mjs';

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
const today = (now) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Santiago' }).format(new Date(now()));
const cookies = (req) => Object.fromEntries((req.headers.cookie || '').split(/;\s*/).filter(Boolean).map((c) => c.split('=').map(decodeURIComponent)));
const PROD = () => process.env.NODE_ENV === 'production';

export function createApp(db, { now = () => Date.now(), authConfig = null } = {}) {
  const core = createCore(db, { now });
  const auth = authConfig ? createAuth(core, authConfig) : null;
  const { one, canEdit, canPublish, audit } = core;

  const districtOf = async (url) => {
    const slug = url.searchParams.get('distrito');
    return slug ? one('SELECT * FROM district WHERE slug=$1', [slug]) : one('SELECT * FROM district ORDER BY id LIMIT 1');
  };
  const congsOf = (districtId) => db.query('SELECT id,name,color,kind,archived FROM congregation WHERE district_id=$1 ORDER BY id', [districtId]);

  async function handle(req, res) {
    const url = new URL(req.url, 'http://x'); const p = url.pathname;
    const send = (code, obj, headers = {}) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers }); res.end(JSON.stringify(obj)); };
    const text = (code, body, type, headers = {}) => { res.writeHead(code, { 'content-type': type, ...headers }); res.end(body); };
    const body = async () => { let s = ''; for await (const ch of req) { s += ch; if (s.length > 1.5e6) throw new Error('grande'); } return s ? JSON.parse(s) : {}; };
    const sid = cookies(req).sid;
    const u = auth ? await auth.userFromToken(sid) : null;
    const secure = PROD() ? '; Secure' : '';
    try {
      // CSRF: POST solo JSON y, si hay Origin, del mismo host.
      if (req.method === 'POST') {
        const origin = req.headers.origin;
        if (origin && new URL(origin).host !== req.headers.host) return send(403, { error: 'origen no permitido' });
        if (!/application\/json/.test(req.headers['content-type'] || '') && p !== '/auth/logout') return send(415, { error: 'se requiere JSON' });
      }
      if (p === '/healthz') { await db.query('SELECT 1'); return send(200, { ok: true }); }

      // ---------- identidad ----------
      if (p === '/auth/login' && req.method === 'GET') {
        if (!auth) return send(503, { error: 'ingreso no configurado (faltan credenciales de Google)' });
        res.writeHead(302, { location: await auth.startLogin() }); return res.end();
      }
      if (p === '/auth/callback' && req.method === 'GET') {
        if (!auth) return send(503, { error: 'ingreso no configurado' });
        const r = await auth.finishLogin(req.url);
        if (!r.ok) return text(r.code, `<!doctype html><meta charset=utf-8><title>Acceso</title><p>${String(r.message).replace(/[<>&]/g, '')}</p><p><a href="/">Volver</a></p>`, 'text/html; charset=utf-8');
        res.writeHead(302, { location: '/', 'set-cookie': `sid=${r.token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${POLICY.sessionHours * 3600}${secure}` }); return res.end();
      }
      if (p === '/auth/logout' && req.method === 'POST') {
        if (sid && auth) await auth.logout(sid);
        return send(200, { ok: true }, { 'set-cookie': `sid=; Max-Age=0; Path=/${secure}` });
      }

      // ---------- lectura pública (siempre la última revisión publicada) ----------
      if (p === '/api/data' && req.method === 'GET') {
        const dist = await districtOf(url); if (!dist) return send(404, { error: 'distrito no existe' });
        const congs = await congsOf(dist.id);
        let me = null;
        if (u) {
          const ids = congs.map((g) => g.id), edit = [], publish = [], pastor = [];
          for (const id of ids) { if (await canEdit(u, id)) edit.push(id); if (await canPublish(u, id)) publish.push(id); if (await core.isPastor(u, id)) pastor.push(id); }
          me = { email: u.email, name: u.name, admin: (u.is_admin && u.district_id === dist.id) || u.is_super, super: u.is_super, district: dist.slug, edit, publish, pastor, memberships: edit };
        }
        return send(200, { me, today: today(now), district: { slug: dist.slug, name: dist.name, org: dist.org }, congs, rev: await core.revisionOf(dist.id), items: await core.publicItems(dist.id), login: !!auth });
      }
      if (p === '/api/draft' && req.method === 'GET') {
        if (!u) return send(401, { error: 'sin sesión' });
        const dist = await districtOf(url); if (!dist) return send(404, { error: 'distrito no existe' });
        const items = [], pending = {};
        for (const g of await congsOf(dist.id)) {
          if (!(await canEdit(u, g.id))) continue;
          const live = await core.liveItems(g.id); items.push(...live);
          const pub = await one('SELECT snapshot FROM publication WHERE congregation_id=$1 ORDER BY rev DESC LIMIT 1', [g.id]);
          const sig = (arr) => JSON.stringify(arr.map((i) => [i.key, i.ver, i.cover ?? null]).sort());
          pending[g.id] = sig(await core.project(live)) === sig(pub ? pub.snapshot : []) ? 0 : 1;
        }
        return send(200, { items, pending });
      }
      if (p === '/api/publish/revisions' && req.method === 'GET') {
        const c = Number(url.searchParams.get('congregation')); if (!u) return send(401, { error: 'sin sesión' }); if (!(await canEdit(u, c))) return send(403, { error: 'sin permiso' });
        return send(200, { revisions: await db.query('SELECT rev,action,of_rev,at,withdrawn FROM publication WHERE congregation_id=$1 ORDER BY rev', [c]) });
      }
      if (p === '/api/publish' && req.method === 'POST') {
        if (!u) return send(401, { error: 'sin sesión' });
        const b = await body(), c = Number(b.congregation), g = await core.cong(c);
        if (!g) return send(404, { error: 'congregación no existe' });
        if (!(await canPublish(u, c))) return send(403, { error: 'sin permiso para publicar' });
        if (!['publish', 'revert', 'withdraw'].includes(b.action)) return send(400, { error: 'acción inválida' });
        const r = await core.publishSnapshot(c, u, b.action, b.action === 'revert' ? Number(b.rev) : null);
        if (!r) return send(404, { error: 'revisión no existe' });
        await audit(u, { publish: 'Publicó', revert: 'Revirtió', withdraw: 'Retiró' }[b.action], `${g.name} · revisión ${r.rev}${b.action === 'revert' ? ' (de ' + b.rev + ')' : ''}`, g.district_id);
        return send(200, r);
      }
      if (p === '/api/data' && req.method === 'POST') { if (!u) return send(401, { error: 'sin sesión' }); const [code, out] = await core.saveItem(u, await body()); return send(code, out); }

      // ---------- flujo de reemplazo ----------
      if (p === '/api/assignments' && req.method === 'GET') { if (!u) return send(401, { error: 'sin sesión' }); return send(200, { assignments: await core.myAssignments(u) }); }
      if (p === '/api/assignments' && req.method === 'POST') { if (!u) return send(401, { error: 'sin sesión' }); const b = await body(); const [c, o] = await core.assign(u, b.item_key, b.assignee); return send(c, o); }
      let m;
      if ((m = p.match(/^\/api\/assignments\/(\d+)\/respond$/)) && req.method === 'POST') { if (!u) return send(401, { error: 'sin sesión' }); const b = await body(); const [c, o] = await core.respond(u, m[1], b.accept === true); return send(c, o); }
      if (p === '/api/cases' && req.method === 'GET') { if (!u) return send(401, { error: 'sin sesión' }); return send(200, { cases: await core.casesFor(u) }); }
      if ((m = p.match(/^\/api\/cases\/(\d+)\/replacement$/)) && req.method === 'POST') { if (!u) return send(401, { error: 'sin sesión' }); const b = await body(); const [c, o] = await core.propose(u, m[1], b.assignee); return send(c, o); }
      if (p === '/api/exceptions' && req.method === 'GET') {
        if (!u) return send(401, { error: 'sin sesión' });
        const dist = await districtOf(url); let any = u.is_super || u.is_admin;
        if (!any) for (const g of await congsOf(u.district_id)) if (await core.isPastor(u, g.id)) { any = true; break; }
        if (!any) return send(403, { error: 'solo responsables de escalamiento' });
        void dist; return send(200, { exceptions: await core.exceptionsFor(u) });
      }
      if ((m = p.match(/^\/api\/exceptions\/(\d+)\/resolve$/)) && req.method === 'POST') { if (!u) return send(401, { error: 'sin sesión' }); const [c, o] = await core.resolveException(u, m[1]); return send(c, o); }

      if (p === '/api/people' && req.method === 'GET') { // candidatos para asignar: solo quienes pueden editar; nombre y correo, nada más
        if (!u) return send(401, { error: 'sin sesión' });
        const ok = u.is_super || u.is_admin || (await db.query("SELECT 1 x FROM membership WHERE user_id=$1 AND role IN ('coordinador','publicador')", [u.id])).length;
        if (!ok) return send(403, { error: 'sin permiso' });
        return send(200, { people: await db.query("SELECT email,name FROM app_user WHERE district_id=$1 AND status='Activo' ORDER BY name", [u.district_id]) });
      }
      // ---------- canales de lectura: ICS / API v1 / PDF (mismos datos publicados y misma revisión) ----------
      if (p === '/calendario.ics' || p === '/api/v1/agenda' || p === '/api/v1/congregaciones') {
        const dist = await districtOf(url); if (!dist) return send(404, { error: 'distrito no existe' });
        const congs = (await congsOf(dist.id)).filter((g) => !g.archived);
        const cors = { 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=300' };
        if (p === '/api/v1/congregaciones') return send(200, { distrito: dist.slug, congregaciones: congs.map(({ id, name, kind, color }) => ({ id, name, kind, color })) }, cors);
        const ch = url.searchParams.get('iglesia'), ids = ch ? [Number(ch)] : congs.map((c) => c.id);
        const desde = url.searchParams.get('desde') || '0000-01-01', hasta = url.searchParams.get('hasta') || '9999-12-31';
        if ((desde !== '0000-01-01' && !validDate(desde)) || (hasta !== '9999-12-31' && !validDate(hasta))) return send(400, { error: 'fechas inválidas (YYYY-MM-DD)' });
        const nm = Object.fromEntries(congs.map((c) => [c.id, c.name])), rev = await core.revisionOf(dist.id);
        const rows = (await core.publicItems(dist.id)).filter((i) => ['talk', 'event'].includes(i.kind) && ids.includes(i.c) && i.date >= desde && i.date <= hasta).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
        if (p === '/api/v1/agenda') return send(200, { distrito: dist.slug, revision: rev, actividades: rows.map((i) => ({ id: i.key, tipo: i.kind === 'talk' ? 'predicacion' : 'actividad', congregacion: nm[i.c], congregacion_id: i.c, fecha: i.date, hora: i.time || null, titulo: i.kind === 'talk' ? i.title || 'Predicación' : i.title, responsable: i.who, cobertura: i.cover ?? null, descripcion: i.desc, version: i.ver })) }, cors);
        const esc = (t) => String(t || '').replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');
        const stamp = new Date(now()).toISOString().replace(/[-:]|\.\d+/g, '');
        const ev = rows.map((i) => {
          const d = i.date.replaceAll('-', ''), t = (i.time || '').replace(':', ''), hh = t ? Number(t.slice(0, 2)) : 0, end = t ? String((hh + 1) % 24).padStart(2, '0') + t.slice(2) : '';
          const dt = t ? [`DTSTART;TZID=America/Santiago:${d}T${t}00`, `DTEND;TZID=America/Santiago:${d}T${end}00`] : [`DTSTART;VALUE=DATE:${d}`];
          return ['BEGIN:VEVENT', `UID:${i.key}@pastoralia`, `DTSTAMP:${stamp}`, ...dt, `SUMMARY:${esc(i.kind === 'talk' ? i.who : i.title)}`, `LOCATION:${esc(nm[i.c])}`, `DESCRIPTION:${esc([i.kind === 'talk' ? i.title : i.who, i.desc].filter(Boolean).join(' — '))}`, 'END:VEVENT'].join('\r\n');
        });
        return text(200, ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//PastoralIA//ES', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${esc(dist.name)}`, `X-PASTORALIA-REV:${rev}`, 'X-WR-TIMEZONE:America/Santiago', ...ev, 'END:VCALENDAR', ''].join('\r\n'), 'text/calendar; charset=utf-8', cors);
      }
      if (p === '/informativo.pdf' && req.method === 'GET') {
        const from = url.searchParams.get('semana'), ch = url.searchParams.get('iglesia');
        if (!validDate(from)) return send(400, { error: 'semana inválida' });
        const dist = await districtOf(url); if (!dist) return send(404, { error: 'distrito no existe' });
        const mon = new Date(from + 'T12:00:00'); mon.setDate(mon.getDate() - ((mon.getDay() + 6) % 7)); const f = mon.toISOString().slice(0, 10);
        const e = new Date(mon); e.setDate(e.getDate() + 6); const t = e.toISOString().slice(0, 10);
        const all = (await congsOf(dist.id)).filter((g) => !g.archived), nm = Object.fromEntries(all.map((r) => [r.id, r.name]));
        const cs = ch === null || ch === '' ? all.map((r) => r.id) : [Number(ch)]; if (cs.some((c) => !(c in nm))) return send(400, { error: 'iglesia inválida' });
        const rows = (await core.publicItems(dist.id)).filter((i) => ['talk', 'event'].includes(i.kind) && cs.includes(i.c) && i.date >= f && i.date <= t).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
        const lines = [`Semana ${f} al ${t} - ${cs.length === 1 ? nm[cs[0]] : dist.name} - revision ${await core.revisionOf(dist.id)}`, '', ...rows.map((i) => `${i.date} ${i.time || '--:--'}  ${i.kind === 'talk' ? i.who : i.title}${i.kind === 'event' && i.who ? ' - ' + i.who : ''}  (${nm[i.c]})`)];
        if (!rows.length) lines.push('Sin predicaciones ni actividades esta semana.');
        return text(200, makePdf('Agenda - ' + dist.name, lines), 'application/pdf', { 'content-disposition': `inline; filename="agenda-${f}.pdf"`, 'cache-control': 'no-store' });
      }

      // ---------- agenda pastoral privada ----------
      if (p === '/api/pastoral') {
        if (!u) return send(403, null);
        if (req.method === 'GET') return send(200, (await db.query('SELECT id,category,title,date,COALESCE(end_date,date) "endDate",time,finish,COALESCE(congregation_id,-1) c,place,notes,done,version ver FROM pastoral_commitment WHERE owner_id=$1 ORDER BY date,time', [u.id])));
        const b = await body();
        if (b.remove) { await db.query('DELETE FROM pastoral_commitment WHERE id=$1 AND owner_id=$2 AND version=$3', [b.id, u.id, b.ver]); return send(200, {}); }
        if (!validDate(b.date) || !validTime(b.time) || !validTime(b.finish) || !b.title) return send(400, { error: 'datos inválidos' });
        const mine = await db.query('SELECT title,date,COALESCE(end_date,date) "endDate",time,finish FROM pastoral_commitment WHERE owner_id=$1 AND id<>$2', [u.id, b.id || 0]);
        const clash = mine.filter((x) => x.date <= (b.endDate || b.date) && b.date <= x.endDate && x.time && b.time && (x.date + x.time) < ((b.endDate || b.date) + (b.finish || b.time)) && (b.date + b.time) < (x.endDate + (x.finish || x.time))).map((x) => x.title);
        const v = [b.category || 'Otro', String(b.title).slice(0, 160), b.date, b.endDate || b.date, b.time || '', b.finish || '', Number(b.c) >= 0 ? Number(b.c) : null, b.place || '', String(b.notes || '').slice(0, 2000), !!b.done];
        if (b.id) { const r = await db.query('UPDATE pastoral_commitment SET category=$1,title=$2,date=$3,end_date=$4,time=$5,finish=$6,congregation_id=$7,place=$8,notes=$9,done=$10,version=version+1 WHERE id=$11 AND owner_id=$12 AND version=$13 RETURNING id', [...v, b.id, u.id, b.ver]); if (!r.length) return send(409, { error: 'cambió' }); }
        else await db.query('INSERT INTO pastoral_commitment(category,title,date,end_date,time,finish,congregation_id,place,notes,done,owner_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)', [...v, u.id]);
        return send(200, { clash });
      }

      // ---------- administración (usuarios, congregaciones, distritos) ----------
      if (p === '/api/admin') {
        if (!u || (!u.is_admin && !u.is_super)) return send(403, null);
        let scope;
        if (u.is_super) { scope = url.searchParams.get('distrito') ? await one('SELECT * FROM district WHERE slug=$1', [url.searchParams.get('distrito')]) : (u.district_id ? await one('SELECT * FROM district WHERE id=$1', [u.district_id]) : await one('SELECT * FROM district ORDER BY id LIMIT 1')); }
        else scope = await one('SELECT * FROM district WHERE id=$1', [u.district_id]);
        if (!scope) return send(404, { error: 'distrito no existe' });
        if (req.method === 'POST') {
          const b = await body();
          if (b.restore) { const [c, o] = await core.saveItem(u, b); return send(c, o); }
          if (b.action === 'district') {
            if (!u.is_super) return send(403, { error: 'solo administración de plataforma' });
            const slug = String(b.slug || '').toLowerCase();
            if (!/^[a-z0-9-]{3,40}$/.test(slug) || !b.name) return send(400, { error: 'slug/nombre inválido' });
            if (await one('SELECT 1 x FROM district WHERE slug=$1', [slug])) return send(409, { error: 'ya existe' });
            await db.query('INSERT INTO district(slug,name,org) VALUES($1,$2,$3)', [slug, String(b.name).slice(0, 100), String(b.org || '').slice(0, 100)]); await audit(u, 'Creó distrito', slug, scope.id); return send(200, { slug });
          }
          if (b.action === 'cong') {
            const name = String(b.name || '').trim().slice(0, 80), color = /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : '#3979dc', kind = b.kind === 'group' ? 'group' : 'church';
            if (!name) return send(400, { error: 'nombre requerido' });
            if (b.id === undefined || b.id === null) {
              try { const r = await one('INSERT INTO congregation(district_id,name,color,kind) VALUES($1,$2,$3,$4) RETURNING id', [scope.id, name, color, kind]); await audit(u, 'Creó congregación', name, scope.id); return send(200, { id: r.id }); }
              catch (e) { if (e.code === '23505') return send(409, { error: 'ya existe una congregación con ese nombre' }); throw e; }
            }
            const g = await core.cong(b.id); if (!g || g.district_id !== scope.id) return send(404, { error: 'no existe' });
            await db.query('UPDATE congregation SET name=$1,color=$2,kind=$3,archived=$4 WHERE id=$5', [name, color, kind, !!b.archived, g.id]);
            if (b.archived && !g.archived) await core.publishSnapshot(g.id, u, 'withdraw'); // archivar retira lo público con el mismo contrato
            await audit(u, b.archived ? 'Archivó congregación' : 'Editó congregación', name, scope.id); return send(200, {});
          }
          // alta / edición de usuario (el acceso real lo da Google; aquí solo se registra quién puede entrar y con qué alcance)
          const email = String(b.email || '').trim().toLowerCase();
          if (!/^\S+@\S+\.\S+$/.test(email) || !['Activo', 'Suspendido', 'Revocado'].includes(b.status) || !String(b.name || '').trim()) return send(400, { error: 'datos inválidos' });
          const ids = [...new Set((b.congregations || []).map(Number))];
          for (const id of ids) { const g = await core.cong(id); if (!g || g.district_id !== scope.id) return send(400, { error: 'congregación fuera del distrito' }); }
          const role = ['coordinador', 'publicador', 'pastor'].includes(b.role) ? b.role : 'coordinador';
          const cur = await one('SELECT * FROM app_user WHERE lower(email)=$1', [email]);
          if (cur && cur.district_id !== scope.id && !u.is_super) return send(403, { error: 'usuario de otro distrito' });
          if (cur && cur.version !== b.ver) return send(409, { error: 'cambió' });
          if (cur && cur.id === u.id && !b.admin && !u.is_super) return send(400, { error: 'no puedes quitarte tu propio rol de administrador' });
          try {
            await db.tx(async (t) => {
              let id;
              if (!cur) id = (await t.query('INSERT INTO app_user(district_id,email,name,status,is_admin) VALUES($1,$2,$3,$4,$5) RETURNING id', [scope.id, email, String(b.name).slice(0, 100), b.status, !!b.admin]))[0].id;
              else { id = cur.id; await t.query('UPDATE app_user SET name=$1,status=$2,is_admin=$3,version=version+1 WHERE id=$4', [String(b.name).slice(0, 100), b.status, !!b.admin, id]); }
              await t.query('DELETE FROM membership WHERE user_id=$1', [id]);
              for (const cid of ids) await t.query('INSERT INTO membership(user_id,congregation_id,role) VALUES($1,$2,$3)', [id, cid, role]);
              if (b.status !== 'Activo') await t.query('DELETE FROM session WHERE user_id=$1', [id]); // revoca sesiones al instante
              await audit(u, cur ? 'Cambió acceso' : 'Registró acceso', email, scope.id, t);
            });
          } catch (e) { if (e.code === '23505') return send(409, { error: 'ese correo ya está registrado' }); throw e; }
          return send(200, {});
        }
        const users = (await db.query(`SELECT u.id,u.email,u.name,u.status,u.version ver,u.is_admin admin,u.is_super super,u.last_login_at,
            COALESCE((SELECT array_agg(DISTINCT congregation_id) FROM membership m WHERE m.user_id=u.id),'{}') congregations,
            (SELECT min(role) FROM membership m WHERE m.user_id=u.id) role FROM app_user u WHERE u.district_id=$1 ORDER BY u.name`, [scope.id]))
          .map((r) => ({ ...r, position: r.admin ? 'Administrador' : (r.role || 'Sin congregación') }));
        return send(200, {
          district: scope.slug, districts: u.is_super ? await db.query('SELECT slug,name,org FROM district ORDER BY id') : undefined,
          congregations: await db.query('SELECT * FROM congregation WHERE district_id=$1 ORDER BY id', [scope.id]), users,
          history: await db.query('SELECT id, at stamp, actor_label actor, action, label FROM audit_event WHERE district_id=$1 ORDER BY id DESC LIMIT 100', [scope.id]),
          trash: (await db.query('SELECT i.* FROM agenda_item i JOIN congregation g ON g.id=i.congregation_id WHERE i.deleted_at IS NOT NULL AND g.district_id=$1', [scope.id]))
            .map((r) => ({ ...toItem(r), label: `${r.kind} · ${r.title || r.who} ${r.date || ''}` })),
        });
      }

      // ---------- estáticos ----------
      const file = p === '/' ? '/index.html' : p, full = path.normalize(path.join(PUBLIC_DIR, file));
      if (!full.startsWith(PUBLIC_DIR) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) return text(404, 'no encontrado', 'text/plain');
      return text(200, fs.readFileSync(full), MIME[path.extname(full)] || 'application/octet-stream', {
        'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
        ...(PROD() ? { 'strict-transport-security': 'max-age=31536000' } : {}),
      });
    } catch (e) {
      if (e instanceof SyntaxError) return send(400, { error: 'solicitud inválida' });
      console.error('[error]', req.method, p, e.message); return send(500, { error: 'error interno' });
    }
  }
  const server = http.createServer(handle);
  server.core = core; server.sweep = core.sweep;
  return server;
}
