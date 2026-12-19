// PastoralIA — frontend sin build. Todo texto de usuario se inserta con textContent (sin innerHTML).
const $ = (s) => document.querySelector(s);
const h = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'style') Object.assign(e.style, v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(k));
  return e;
};
const COLORS = []; // se llena desde /api/data (color por id de congregación)
const NAMES = []; const KINDS = {};
const KIND = { talk: 'Predicación', shift: 'Turno de anciano', event: 'Actividad', elder: 'Anciano', board: 'Directiva de grupo', reception: 'Recepción' };
const CATS = ['Visitación pastoral', 'Reunión administrativa', 'Consejería pastoral', 'Viaje o comisión', 'Estudio bíblico', 'Atención de emergencia', 'Preparación de sermones', 'Familia y descanso'];

// ---- fechas (mediodía local evita saltos de DST) ----
const D = (s) => new Date(s + 'T12:00:00');
const iso = (d) => [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
const addDays = (s, n) => { const d = D(s); d.setDate(d.getDate() + n); return iso(d); };
const monday = (s) => addDays(s, -((D(s).getDay() + 6) % 7));
const monthStart = (s) => s.slice(0, 8) + '01';
const addMonths = (s, n) => { const d = D(monthStart(s)); d.setMonth(d.getMonth() + n); return iso(d); };
const fmt = (s, o = { day: 'numeric', month: 'short' }) => D(s).toLocaleDateString('es-CL', o).replaceAll('.', '');
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const rangeLabel = (a, b) => (monthStart(a) === monthStart(b) ? Number(a.slice(-2)) : fmt(a)) + ' al ' + fmt(b, { day: 'numeric', month: 'long' }) + ' de ' + b.slice(0, 4);
const overlaps = (i, from, to) => i.date && i.date <= to && (i.kind === 'shift' ? i.end : i.date) >= from;

const st = { data: null, loading: true, error: '', view: 'agenda', pastoral: [], admin: null, adminTab: 'Usuarios' };
const params = new URLSearchParams(location.search);
// El estado inicial se toma de la URL ANTES de pintar (HU-03/HU-23).
st.week = monday(/^\d{4}-\d\d-\d\d$/.test(params.get('semana') || '') ? params.get('semana') : '') || '';
st.church = params.has('iglesia') && Number.isInteger(Number(params.get('iglesia'))) ? Number(params.get('iglesia')) : -1;
st.distrito = params.get('distrito') || '';
if (['calendario', 'admin'].includes(params.get('vista'))) st.view = params.get('vista');
const syncUrl = () => {
  const p = new URLSearchParams({ vista: st.view === 'agenda' ? 'lectura' : st.view });
  if (st.distrito) p.set('distrito', st.distrito); if (st.week) p.set('semana', st.week); if (st.church >= 0) p.set('iglesia', st.church);
  history.replaceState(null, '', '?' + p);
};

async function api(path, body) {
  const r = await fetch(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw Object.assign(new Error(j?.error || 'No se pudo completar la solicitud.'), { status: r.status });
  return j;
}
async function load() {
  st.loading = true; st.error = ''; render();
  try {
    st.data = await api('/api/data' + (st.distrito ? '?distrito=' + encodeURIComponent(st.distrito) : ''));
    COLORS.length = 0; NAMES.length = 0; for (const k of Object.keys(KINDS)) delete KINDS[k];
    for (const g of st.data.congs) { COLORS[g.id] = g.color; NAMES[g.id] = g.name; KINDS[g.id] = g.kind; }
    if (st.church >= 0 && !(st.church in KINDS)) st.church = -1; // iglesia inexistente en este distrito
    document.title = 'PastoralIA · ' + st.data.district.name; $('#dname').textContent = st.data.district.name.replace(/^Distrito /, '');
    if (!st.week || !/^\d{4}/.test(st.week) || st.week === 'NaN-NaN-NaN') st.week = monday(st.data.today);
    if (st.data.me) st.pastoral = await api('/api/pastoral').catch(() => []);
  } catch { st.error = 'No se pudo cargar la agenda.'; }
  st.loading = false; render();
  if (st.data?.needs2fa && !dlg.open) enrollDlg();
}

const me = () => st.data?.me;
const canEdit = (c) => !!me() && !KINDS_ARCHIVED(c) && (me().super || me().admin || (me().memberships || []).includes(c));
const KINDS_ARCHIVED = (c) => !!st.data?.congs.find((g) => g.id === c)?.archived;
const churches = () => NAMES; // arreglo disperso indexado por id de congregación
const activeCongs = () => (st.data?.congs || []).filter((g) => !g.archived);
const isChurch = (c) => KINDS[c] === 'church'; // iglesia: ancianos de turno; grupo: director

// ---- componentes ----
function person(x) {
  return h('span', { class: 'person' }, x?.photo ? h('img', { src: x.photo, alt: '' }) : h('span', { class: 'avatar' }),
    h('span', {}, h('b', {}, x.who), x.phone ? h('small', {}, h('a', { href: 'tel:' + x.phone.replace(/[^+\d]/g, '') }, x.phone)) : null));
}
function entry(i, onclick) {
  const t = i.kind === 'talk' ? i.who : i.title;
  return h('button', { class: 'entry', style: { '--accent': COLORS[i.c] ?? '#999' }, onclick },
    h('b', {}, t), h('small', {}, [i.time, churches()[i.c], i.kind === 'event' ? i.who : i.title].filter(Boolean).join(' · ')));
}
function churchFilter() {
  return h('div', { class: 'bar chips' }, h('button', { 'aria-pressed': st.church === -1, onclick: () => setChurch(-1) }, 'Todo el distrito'),
    activeCongs().map((g) => h('button', { 'aria-pressed': st.church === g.id, style: { '--accent': g.color }, onclick: () => setChurch(g.id) }, g.name)));
}
const setChurch = (c) => { st.church = c; syncUrl(); render(); };
const visibleChurches = () => (st.church < 0 ? activeCongs().map((g) => g.id) : [st.church]);

// ---- vistas ----
function agenda() {
  const from = st.week, to = addDays(from, 6), items = st.data.items.filter((i) => visibleChurches().includes(i.c));
  const isNow = monday(st.data.today) === from;
  const nav = h('div', { class: 'bar' },
    h('button', { 'aria-label': 'Semana anterior', onclick: () => { st.week = addDays(from, -7); syncUrl(); render(); } }, '‹'),
    h('button', { onclick: () => { st.week = monday(st.data.today); syncUrl(); render(); } }, 'Hoy'),
    h('button', { 'aria-label': 'Semana siguiente', onclick: () => { st.week = addDays(from, 7); syncUrl(); render(); } }, '›'),
    h('span', { class: 'grow' }), h('button', { onclick: shareDlg }, 'Compartir'));
  const duties = visibleChurches().map((c) => {
    const board = items.find((i) => i.kind === 'board' && i.c === c);
    const shifts = items.filter((i) => i.kind === 'shift' && i.c === c && overlaps(i, from, to));
    const rec = items.filter((i) => i.kind === 'reception' && i.c === c && overlaps(i, from, to));
    const recBlock = isChurch(c) ? [...rec.map((r) => h('div', {}, h('small', {}, 'Recepción · ' + fmt(r.date)), ...['Diácono', 'Diaconisa'].flatMap((role) => { const n = r.team.filter((m) => m.role === role).map((m) => m.name); return n.length ? [h('div', {}, role + (n.length > 1 ? 's' : '') + ' · ' + n.join(', '))] : []; }),
      canEdit(c) ? h('button', { onclick: () => receptionDlg(c, r.date, r) }, 'Editar') : null)), !rec.length && canEdit(c) ? h('button', { onclick: () => receptionDlg(c, from) }, '+ Recepción') : null] : null;
    return h('div', { class: 'duty', style: { '--accent': COLORS[c] } }, h('h3', {}, churches()[c]),
      isChurch(c)
        ? (shifts.length ? shifts.map(person) : [h('span', { class: 'vacancy' }, 'Sin asignar'), canEdit(c) ? h('button', { onclick: () => editDlg({ kind: 'shift', c, date: from, end: to }) }, 'Asignar turno') : null])
        : [h('small', {}, 'Director de grupo'), h('div', {}, h('b', {}, board?.title || 'Sin registrar')), canEdit(c) ? h('button', { onclick: () => editDlg(board || { kind: 'board', c }) }, 'Editar directiva') : null], recBlock);
  });
  const list = items.filter((i) => ['talk', 'event'].includes(i.kind) && overlaps(i, from, to)).sort((a, b) => (a.date + (a.time || '99')).localeCompare(b.date + (b.time || '99')));
  const days = new Map(); for (const i of list) (days.get(i.date) || days.set(i.date, []).get(i.date)).push(i);
  return h('div', {},
    churchFilter(),
    h('section', { class: 'banner' }, h('div', { class: 'eyebrow' }, isNow ? 'Semana actual' : 'Semana seleccionada'), h('h2', {}, rangeLabel(from, to)),
      h('p', {}, 'Consulta quién está a cargo de cada congregación y revisa las actividades de la semana.'), nav),
    h('div', { class: 'duties' }, duties),
    h('h2', {}, 'Predicaciones y actividades'),
    days.size ? [...days].map(([d, es]) => h('div', { class: 'day' }, h('h3', {}, cap(fmt(d, { weekday: 'long', day: 'numeric', month: 'long' }))), es.map((e) => entry(e, () => readDlg(e)))))
      : h('p', { class: 'state' }, 'No hay predicaciones ni actividades esta semana.'),
    h('div', { class: 'bar tools' }, h('button', { onclick: () => exportPng() }, 'Informativo PNG'), h('a', { class: 'btn', href: '/informativo.pdf?' + new URLSearchParams({ semana: st.week, ...(st.church >= 0 ? { iglesia: st.church } : {}) }), target: '_blank', rel: 'noopener' }, 'Informativo PDF'),
      me() && visibleChurches().some((x) => canEdit(x)) ? h('button', { class: 'primary', onclick: () => editDlg({ kind: 'event', c: st.church >= 0 ? st.church : (activeCongs().find((g) => canEdit(g.id)) || {}).id, date: from }) }, '+ Nuevo registro') : null));
}

function calendario() {
  const first = monthStart(st.week), start = monday(first), items = st.data.items.filter((i) => visibleChurches().includes(i.c) && ['talk', 'event'].includes(i.kind));
  const cells = []; for (let n = 0; n < 42; n++) {
    const d = addDays(start, n), es = items.filter((i) => i.date === d);
    cells.push(h('div', { class: 'cell' + (d.slice(0, 7) !== first.slice(0, 7) ? ' out' : '') + (d === st.data.today ? ' today' : ''), onclick: () => { st.week = monday(d); st.view = 'agenda'; syncUrl(); render(); } },
      h('b', {}, Number(d.slice(-2))), es.slice(0, 3).map((e) => h('span', { class: 'dot', style: { '--accent': COLORS[e.c] } }, (e.time || '') + ' ' + (e.kind === 'talk' ? e.who : e.title))), es.length > 3 ? '+' + (es.length - 3) : null));
  }
  return h('div', {}, churchFilter(),
    h('div', { class: 'bar' }, h('button', { onclick: () => { st.week = monday(addMonths(first, -1)); render(); } }, '‹'), h('h2', { class: 'grow' }, cap(fmt(first, { month: 'long', year: 'numeric' }))), h('button', { onclick: () => { st.week = monday(addMonths(first, 1)); render(); } }, '›')),
    h('div', { class: 'cal' }, ['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((x) => h('div', { class: 'h' }, x)), cells));
}

function directorio() {
  const els = st.data.items.filter((i) => i.kind === 'elder');
  return h('div', {}, h('h2', {}, 'Directorio de ancianos'), els.length ? els.map((e) => h('div', { class: 'entry', style: { '--accent': COLORS[e.c] } }, person(e), h('small', {}, churches()[e.c])))
    : h('p', { class: 'state' }, 'No hay ancianos registrados.'),
    me() && activeCongs().some((g) => g.kind === 'church' && canEdit(g.id)) ? h('button', { onclick: () => editDlg({ kind: 'elder', c: activeCongs().find((g) => g.kind === 'church' && canEdit(g.id)).id }) }, '+ Nuevo anciano') : null);
}

function pastoral() {
  if (!me()) return h('p', { class: 'state' }, 'Ingresa para ver tu agenda pastoral privada.');
  const p = st.pastoral;
  return h('div', {}, h('h2', {}, 'Mi agenda pastoral'), h('p', {}, 'Tus compromisos quedan fuera del enlace público y de los informativos.'),
    h('button', { class: 'primary', onclick: () => pastoralDlg({ category: CATS[0], date: st.data.today, c: -1 }) }, '+ Nuevo compromiso'),
    p.length ? p.map((x) => h('button', { class: 'entry', style: { '--accent': '#667085' }, onclick: () => pastoralDlg(x) }, h('b', {}, (x.done ? '✓ ' : '') + x.title), h('small', {}, [fmt(x.date), x.time, x.category].filter(Boolean).join(' · ')))) : h('p', { class: 'state' }, 'Sin compromisos.'));
}

async function adminView() {
  if (!me()?.admin) return h('p', { class: 'state' }, 'Acceso restringido.');
  if (!st.admin) { try { st.admin = await api('/api/admin' + (st.distrito ? '?distrito=' + encodeURIComponent(st.distrito) : '')); } catch { return h('p', { class: 'state error' }, 'No se pudo cargar la administración.'); } }
  const a = st.admin, cname = (id) => a.congregations.find((g) => g.id === id)?.name || '#' + id;
  const tabs = ['Usuarios', 'Congregaciones', 'Integraciones', 'Historial', 'Papelera', ...(me().super ? ['Distritos'] : [])].map((t) => h('button', { 'aria-pressed': st.adminTab === t, onclick: () => { st.adminTab = t; render(); } }, t));
  const reload = async () => { st.admin = null; await load(); };
  let body;
  if (st.adminTab === 'Usuarios') body = [h('button', { class: 'primary', onclick: () => userDlg({ congregations: [], status: 'Activo', ver: 0, admin: false }) }, '+ Invitar usuario'),
    a.users.map((u) => h('button', { class: 'entry', onclick: () => userDlg({ ...u, existing: true, admin: !!u.admin }) }, h('b', {}, u.name + ' · ' + u.status + (u.admin ? ' · Administrador' : '')), h('small', {}, `${u.position} · ${u.congregations.map(cname).join(', ') || 'sin congregaciones'} · ${u.email}`)))];
  else if (st.adminTab === 'Congregaciones') body = [h('button', { class: 'primary', onclick: () => congDlg({ name: '', color: '#3979dc', kind: 'church' }, reload) }, '+ Nueva congregación'),
    a.congregations.map((g) => h('button', { class: 'entry', style: { '--accent': g.color }, onclick: () => congDlg(g, reload) }, h('b', {}, g.name + (g.archived ? ' (archivada)' : '')), h('small', {}, g.kind === 'church' ? 'Iglesia · ancianos de turno' : 'Grupo · director de grupo')))];
  else if (st.adminTab === 'Integraciones') { const o = location.origin, d = a.district; body = [h('p', {}, 'Direcciones de solo lectura (agenda pública) para calendarios y sistemas externos:'),
    ...[['Calendario (suscribir en Google/Apple/Outlook)', `${o}/calendario.ics?distrito=${d}`], ['API JSON de actividades', `${o}/api/v1/agenda?distrito=${d}&desde=YYYY-MM-DD&hasta=YYYY-MM-DD`], ['API JSON de congregaciones', `${o}/api/v1/congregaciones?distrito=${d}`], ['Por congregación', `${o}/calendario.ics?distrito=${d}&iglesia=ID`]]
      .map(([n, u]) => field(n, h('input', { readonly: true, value: u, onfocus: (e) => e.target.select() })))]; }
  else if (st.adminTab === 'Distritos') body = [h('button', { class: 'primary', onclick: () => distritoDlg(reload) }, '+ Nuevo distrito'), a.districts.map((d) => h('a', { class: 'entry', href: '/?distrito=' + d.slug + '&vista=admin' }, h('b', {}, d.name), h('small', {}, d.slug + ' · ' + d.org)))];
  else if (st.adminTab === 'Historial') body = a.history.map((x) => h('div', { class: 'entry' }, h('b', {}, x.action + ' ' + x.label), h('small', {}, x.actor + ' · ' + new Date(x.stamp).toLocaleString('es-CL', { timeZone: 'America/Santiago' }))));
  else body = a.trash.length ? a.trash.map((t) => h('button', { class: 'entry', onclick: async () => { if (confirm('¿Recuperar ' + t.label + '?')) { await api('/api/admin', { ...t, restore: true }); await reload(); } } }, t.label + ' — Recuperar')) : h('p', { class: 'state' }, 'No hay registros eliminados.');
  return h('div', {}, h('h2', {}, 'Administración · ' + st.data.district.name), h('div', { class: 'bar chips' }, tabs), body);
}

// ---- diálogos ----
const dlg = $('#dlg');
const open = (...kids) => { dlg.replaceChildren(...kids); if (!dlg.open) dlg.showModal(); };
const close = () => dlg.close();
const field = (label, input) => h('label', {}, label, input);
function readDlg(e) {
  open(h('h2', {}, KIND[e.kind]), h('p', {}, h('b', {}, e.kind === 'talk' ? e.who : e.title)), h('p', {}, [fmt(e.date, { weekday: 'long', day: 'numeric', month: 'long' }), e.time, churches()[e.c]].filter(Boolean).join(' · ')),
    e.desc ? h('p', {}, e.desc) : null, e.kind === 'event' && e.who ? h('p', {}, 'A cargo: ' + e.who) : null,
    h('footer', { class: 'row' }, canEdit(e.c) ? h('button', { onclick: () => editDlg(e) }, 'Editar') : null, h('button', { onclick: close }, 'Cerrar')));
}
function editDlg(it) {
  const f = { ...it }; let err = h('p', { class: 'error', role: 'alert' });
  const inp = (k, t = 'text', extra = {}) => h('input', { type: t, value: f[k] ?? '', oninput: (e) => (f[k] = e.target.value), ...extra });
  const body = [
    field('Congregación', h('select', { onchange: (e) => (f.c = Number(e.target.value)) }, activeCongs().filter((g) => canEdit(g.id)).map((g) => h('option', { value: g.id, selected: f.c === g.id }, g.name)))),
  ];
  if (f.kind === 'event' || f.kind === 'talk') body.push(field('Tipo', h('select', { onchange: (e) => (f.kind = e.target.value) }, [['event', 'Actividad'], ['talk', 'Predicación']].map(([v, n]) => h('option', { value: v, selected: f.kind === v }, n)))));
  if (f.kind !== 'elder' && f.kind !== 'board') body.push(field('Fecha', inp('date', 'date', { required: true })));
  if (f.kind === 'shift') body.push(field('Hasta', inp('end', 'date')), field('Anciano', h('select', { onchange: (e) => { const el = st.data.items.find((x) => x.key === e.target.value); f.ref = el ? el.key : ''; f.who = el ? el.who : 'Pendiente de reasignación'; } },
    h('option', { value: '' }, 'Pendiente de reasignación'), st.data.items.filter((x) => x.kind === 'elder' && x.c === f.c).map((x) => h('option', { value: x.key, selected: f.ref === x.key }, x.who)))));
  if (f.kind === 'event' || f.kind === 'talk') body.push(field('Hora', inp('time', 'time')), field('Título', inp('title', 'text', { maxlength: 160 })), field(f.kind === 'talk' ? 'Predica' : 'A cargo', inp('who')), field('Descripción', h('textarea', { maxlength: 2000, oninput: (e) => (f.desc = e.target.value) }, f.desc || '')));
  if (f.kind === 'board') body.push(field('Director/a de grupo', inp('title')));
  if (f.kind === 'elder') body.push(field('Nombre', inp('who')), field('Teléfono', inp('phone', 'tel')),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: f.publishPhone !== false, onchange: (e) => (f.publishPhone = e.target.checked) }), 'Mostrar teléfono en la agenda pública'),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: f.publishPhoto !== false, onchange: (e) => (f.publishPhoto = e.target.checked) }), 'Mostrar foto en la agenda pública'),
    field('Foto', h('input', { type: 'file', accept: 'image/*', onchange: async (e) => { f.photo = await squarePhoto(e.target.files[0]).catch(() => { err.textContent = 'Selecciona una foto JPG, PNG o WebP.'; return f.photo; }); } })));
  const save = async (remove) => { err.textContent = ''; try { await api('/api/data', remove ? { key: f.key, ver: f.ver, remove: true } : f); close(); await load(); } catch (e) { err.textContent = e.status === 409 ? 'El registro cambió. Actualiza la página.' : e.message; } };
  open(h('h2', {}, (f.key ? 'Editar · ' : 'Registrar · ') + KIND[f.kind]), ...body, err,
    h('footer', { class: 'row' }, f.key ? h('button', { onclick: () => confirm('¿Eliminar este registro?') && save(true) }, 'Eliminar') : null, h('button', { onclick: close }, 'Cancelar'), h('button', { class: 'primary', onclick: () => save(false) }, 'Guardar')));
}
async function squarePhoto(file) {
  const bmp = await createImageBitmap(file), s = Math.min(bmp.width, bmp.height), c = document.createElement('canvas'); c.width = c.height = 280;
  c.getContext('2d').drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, 280, 280); bmp.close(); return c.toDataURL('image/jpeg', 0.8);
}
function pastoralDlg(x) {
  const f = { ...x }, err = h('p', { class: 'error', role: 'alert' });
  const inp = (k, t = 'text', ex = {}) => h('input', { type: t, value: f[k] ?? '', oninput: (e) => (f[k] = e.target.value), ...ex });
  const save = async (remove) => { try { const r = await api('/api/pastoral', remove ? { id: f.id, ver: f.ver, remove: true } : f); if (r.clash?.length) alert('Atención: coincide con ' + r.clash.join(', ')); close(); await load(); } catch (e) { err.textContent = e.message; } };
  open(h('h2', {}, 'Compromiso privado'), field('Categoría', h('select', { onchange: (e) => (f.category = e.target.value) }, CATS.map((c) => h('option', { selected: f.category === c }, c)))),
    field('Título', inp('title', 'text', { maxlength: 160 })), field('Fecha', inp('date', 'date')), field('Inicio', inp('time', 'time')), field('Término', inp('finish', 'time')), field('Lugar', inp('place')),
    field('Notas', h('textarea', { maxlength: 2000, oninput: (e) => (f.notes = e.target.value) }, f.notes || '')), h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!f.done, onchange: (e) => (f.done = e.target.checked) }), 'Completado'), err,
    h('footer', { class: 'row' }, f.id ? h('button', { onclick: () => save(true) }, 'Eliminar') : null, h('button', { onclick: close }, 'Cancelar'), h('button', { class: 'primary', onclick: () => save(false) }, 'Guardar')));
}
function userDlg(u) {
  const f = { ...u, congregations: [...(u.congregations || [])] }, err = h('p', { class: 'error', role: 'alert' });
  const save = async () => { try { const r = await api('/api/admin' + (st.distrito ? '?distrito=' + encodeURIComponent(st.distrito) : ''), f); st.admin = null; if (r.invite) alert('Código de invitación (entrégalo en persona, se muestra una vez):\n\n' + r.invite); close(); render(); } catch (e) { err.textContent = e.message; } };
  open(h('h2', {}, 'Acceso de usuario'), field('Nombre', h('input', { value: f.name || '', required: true, maxlength: 100, oninput: (e) => (f.name = e.target.value) })),
    field('Correo', h('input', { type: 'email', value: f.email || '', disabled: !!f.existing, oninput: (e) => (f.email = e.target.value) })),
    h('fieldset', {}, h('legend', {}, 'Congregaciones que puede editar'), (st.admin?.congregations || []).filter((g) => !g.archived).map((g) =>
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: f.congregations.includes(g.id), onchange: (e) => { f.congregations = e.target.checked ? [...f.congregations, g.id] : f.congregations.filter((x) => x !== g.id); } }), g.name))),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!f.admin, onchange: (e) => (f.admin = e.target.checked) }), 'Administrador del distrito (gestiona usuarios y congregaciones)'),
    field('Acceso', h('select', { onchange: (e) => (f.status = e.target.value) }, ['Activo', 'Suspendido', 'Revocado'].map((s) => h('option', { selected: f.status === s }, s)))),
    h('small', {}, 'Suspender o revocar cierra sus sesiones y deja solo la vista pública.'), err,
    h('footer', { class: 'row' }, h('button', { onclick: close }, 'Cancelar'), h('button', { class: 'primary', onclick: save }, 'Guardar acceso')));
}
function congDlg(g, done) {
  const f = { action: 'cong', ...g }, err = h('p', { class: 'error', role: 'alert' });
  const save = async (archived) => { try { await api('/api/admin' + (st.distrito ? '?distrito=' + encodeURIComponent(st.distrito) : ''), { ...f, archived }); close(); await done(); } catch (e) { err.textContent = e.message; } };
  open(h('h2', {}, g.id === undefined ? 'Nueva congregación' : 'Congregación'), field('Nombre', h('input', { value: f.name, maxlength: 80, oninput: (e) => (f.name = e.target.value) })),
    field('Tipo', h('select', { onchange: (e) => (f.kind = e.target.value) }, [['church', 'Iglesia (ancianos de turno)'], ['group', 'Grupo (director de grupo)']].map(([v, n]) => h('option', { value: v, selected: f.kind === v }, n)))),
    field('Color', h('input', { type: 'color', value: f.color, oninput: (e) => (f.color = e.target.value) })),
    h('small', {}, 'Archivar bloquea nuevas asignaciones y conserva todo el historial.'), err,
    h('footer', { class: 'row' }, g.id !== undefined ? h('button', { onclick: () => save(!g.archived) }, g.archived ? 'Reactivar' : 'Archivar') : null, h('button', { onclick: close }, 'Cancelar'), h('button', { class: 'primary', onclick: () => save(!!g.archived) }, 'Guardar')));
}
function distritoDlg(done) {
  const f = { action: 'district', slug: '', name: '', org: '' }, err = h('p', { class: 'error', role: 'alert' });
  open(h('h2', {}, 'Nuevo distrito'), field('Identificador (a-z, 0-9, guiones)', h('input', { oninput: (e) => (f.slug = e.target.value) })), field('Nombre', h('input', { placeholder: 'Distrito …', oninput: (e) => (f.name = e.target.value) })),
    field('Organización', h('input', { oninput: (e) => (f.org = e.target.value) })), err,
    h('footer', { class: 'row' }, h('button', { onclick: close }, 'Cancelar'), h('button', { class: 'primary', onclick: async () => { try { await api('/api/admin', f); close(); await done(); } catch (e) { err.textContent = e.message; } } }, 'Crear')));
}
function loginDlg() {
  const f = {}, err = h('p', { class: 'error', role: 'alert' });
  const go = async () => { try { await api('/api/login', f); close(); await load(); } catch (e) { err.textContent = e.message; } };
  open(h('h2', {}, 'Ingresar'), field('Correo', h('input', { type: 'email', autocomplete: 'username', oninput: (e) => (f.email = e.target.value) })),
    field('Contraseña (10+ caracteres)', h('input', { type: 'password', autocomplete: 'current-password', oninput: (e) => (f.password = e.target.value) })),
    field('Código 2FA (si ya lo activaste)', h('input', { inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, oninput: (e) => (f.code = e.target.value || undefined) })),
    field('Código de invitación (solo la primera vez)', h('input', { oninput: (e) => (f.invite = e.target.value || undefined) })), err,
    h('footer', { class: 'row' }, h('button', { onclick: close }, 'Cancelar'), h('button', { class: 'primary', onclick: go }, 'Entrar')));
}
async function enrollDlg() {
  const err = h('p', { class: 'error', role: 'alert' }); let code = '';
  let s; try { s = await api('/api/2fa/setup', {}); } catch (e) { return open(h('h2', {}, 'Segundo factor'), h('p', { class: 'error' }, e.message), h('footer', { class: 'row' }, h('button', { onclick: close }, 'Cerrar'))); }
  open(h('h2', {}, 'Activa tu segundo factor'), h('p', {}, 'Para editar necesitas un código de Google Authenticator (o similar). Agrega una cuenta con «Ingresar clave de configuración» y escribe esta clave:'),
    h('input', { readonly: true, value: s.secret, onfocus: (e) => e.target.select() }), h('p', {}, h('a', { href: s.uri }, 'Abrir en la app autenticadora')),
    field('Código de 6 dígitos', h('input', { inputmode: 'numeric', maxlength: 6, autocomplete: 'one-time-code', oninput: (e) => (code = e.target.value) })), err,
    h('footer', { class: 'row' }, h('button', { onclick: close }, 'Después'), h('button', { class: 'primary', onclick: async () => { try { await api('/api/2fa/enable', { code }); close(); await load(); } catch (e) { err.textContent = e.message; } } }, 'Activar')));
}
function receptionDlg(c, date, cur) {
  const f = cur ? { ...cur, team: (cur.team || []).map((m) => ({ ...m })) } : { kind: 'reception', c, date, team: [] }; const list = h('div');
  const draw = () => list.replaceChildren(...f.team.map((m, i) => h('div', { class: 'bar' }, h('select', { onchange: (e) => (m.role = e.target.value) }, ['Diácono', 'Diaconisa'].map((r) => h('option', { selected: m.role === r }, r))),
    h('input', { value: m.name, placeholder: 'Nombre', oninput: (e) => (m.name = e.target.value) }), h('input', { value: m.phone || '', type: 'tel', placeholder: 'Teléfono (privado)', oninput: (e) => (m.phone = e.target.value) }),
    h('button', { 'aria-label': 'Quitar ' + m.name, onclick: () => { f.team.splice(i, 1); draw(); } }, '×'))));
  draw(); const err = h('p', { class: 'error', role: 'alert' });
  open(h('h2', {}, 'Diáconos y diaconisas de turno'), h('p', {}, 'Los nombres son públicos; los teléfonos no.'), field('Fecha', h('input', { type: 'date', value: f.date, oninput: (e) => (f.date = e.target.value) })), list,
    h('button', { onclick: () => { f.team.push({ role: 'Diácono', name: '', phone: '' }); draw(); } }, '+ Agregar'), err,
    h('footer', { class: 'row' }, h('button', { onclick: close }, 'Cancelar'), h('button', { class: 'primary', onclick: async () => { try { f.team = f.team.filter((m) => m.name.trim()); await api('/api/data', f); close(); await load(); } catch (e) { err.textContent = e.message; } } }, 'Guardar')));
}
function shareDlg() {
  const url = location.origin + '/?' + new URLSearchParams({ vista: 'lectura', semana: st.week, ...(st.church >= 0 ? { iglesia: st.church } : {}) });
  open(h('h2', {}, 'Compartir agenda'), h('p', {}, rangeLabel(st.week, addDays(st.week, 6))), h('p', {}, 'Enlace de solo lectura · ' + (st.church >= 0 ? churches()[st.church] : 'Todo el distrito')),
    h('p', {}, 'La agenda es pública. Las fichas de turno muestran foto y teléfono del anciano salvo que se hayan ocultado en su ficha.'), h('input', { readonly: true, value: url, onfocus: (e) => e.target.select() }),
    h('footer', { class: 'row' }, navigator.share ? h('button', { onclick: () => navigator.share({ title: 'Agenda distrital', url }) }, 'Compartir…') : null,
      h('button', { onclick: async () => { await navigator.clipboard?.writeText(url); close(); } }, 'Copiar enlace'), h('button', { onclick: close }, 'Cerrar')));
}
function exportPng() { // lámina simple con la misma proyección pública y filtro actual
  const from = st.week, to = addDays(from, 6), items = st.data.items.filter((i) => visibleChurches().includes(i.c) && ['talk', 'event'].includes(i.kind) && overlaps(i, from, to)).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const c = document.createElement('canvas'); c.width = 1080; c.height = Math.max(600, 220 + items.length * 70); const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#1c2430'; g.font = 'bold 44px system-ui'; g.fillText('Agenda distrital · Valdivia Sur', 50, 80);
  g.font = '30px system-ui'; g.fillText(rangeLabel(from, to) + ' · ' + (st.church >= 0 ? churches()[st.church] : 'Todo el distrito'), 50, 130);
  items.forEach((i, n) => { g.fillStyle = COLORS[i.c]; g.fillRect(50, 170 + n * 70, 8, 50); g.fillStyle = '#1c2430'; g.font = 'bold 26px system-ui'; g.fillText(`${cap(fmt(i.date, { weekday: 'short', day: 'numeric' }))} ${i.time} · ${i.kind === 'talk' ? i.who : i.title}`, 75, 195 + n * 70); g.font = '22px system-ui'; g.fillStyle = '#667085'; g.fillText(churches()[i.c], 75, 222 + n * 70); });
  c.toBlob((b) => { const a = h('a', { href: URL.createObjectURL(b), download: `agenda-${from}.png` }); a.click(); URL.revokeObjectURL(a.href); });
}

// ---- render ----
const TABS = [['agenda', 'Agenda semanal'], ['calendario', 'Calendario'], ['directorio', 'Directorio'], ['pastoral', 'Mi agenda pastoral'], ['admin', 'Administración']];
async function render() {
  $('#tabs').replaceChildren(...TABS.filter(([k]) => (k !== 'pastoral' && k !== 'admin') || me()).filter(([k]) => k !== 'admin' || me()?.admin)
    .map(([k, n]) => h('button', { role: 'tab', 'aria-selected': st.view === k, onclick: () => { st.view = k; syncUrl(); render(); } }, n)));
  $('#who').replaceChildren(me() ? h('span', {}, `${me().name} · `, h('button', { onclick: async () => { await api('/api/logout', {}); st.admin = null; await load(); } }, 'Salir')) : h('span', {}, 'Solo lectura ', h('button', { onclick: loginDlg }, 'Ingresar')));
  const app = $('#app');
  if (st.loading) return app.replaceChildren(h('p', { class: 'state' }, 'Cargando…'));
  if (st.error) return app.replaceChildren(h('p', { class: 'state error' }, st.error, ' ', h('button', { onclick: load }, 'Reintentar')));
  const v = { agenda, calendario, directorio, pastoral, admin: adminView }[st.view]();
  app.replaceChildren(await v);
}
load();
