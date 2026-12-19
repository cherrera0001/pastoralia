// Datos FICTICIOS para desarrollo. Uso: node seed.mjs  (crea admin y devuelve su código de invitación)
import crypto from 'node:crypto';
import { openDb } from './server.mjs';

const db = openDb();
if (db.prepare('SELECT COUNT(*) n FROM items').get().n) { console.log('La base ya tiene datos; no se siembra.'); process.exit(0); }
const ins = db.prepare(`INSERT INTO items(key,kind,c,date,"end",time,title,who,ref,desc,ministries,team,phone,publish_phone,publish_photo)
  VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
const add = (o) => ins.run(crypto.randomUUID(), o.kind, o.c ?? null, o.date ?? null, o.end ?? o.date ?? null, o.time ?? '', o.title ?? '', o.who ?? '',
  o.ref ?? '', o.desc ?? '', JSON.stringify(o.ministries ?? []), JSON.stringify(o.team ?? []), o.phone ?? '', o.pp ?? 1, 1);
const d = (off) => { const x = new Date(); x.setDate(x.getDate() + off); return x.toISOString().slice(0, 10); };

add({ kind: 'elder', c: 0, who: 'Anciano Demo Uno', phone: '+56 9 1111 1111' });
add({ kind: 'elder', c: 1, who: 'Anciano Demo Dos', phone: '+56 9 2222 2222', pp: 0 });
add({ kind: 'board', c: 2, title: 'Director Demo Tres' });
add({ kind: 'board', c: 3, title: 'Directora Demo Cuatro' });
add({ kind: 'shift', c: 0, date: d(-3), end: d(3), who: 'Anciano Demo Uno', ref: 'Anciano Demo Uno' });
add({ kind: 'shift', c: 1, date: d(-3), end: d(3), who: 'Anciano Demo Dos', ref: 'Anciano Demo Dos' });
add({ kind: 'talk', c: 0, date: d(2), time: '10:00', title: 'Culto Divino', who: 'Predicador Demo' });
add({ kind: 'talk', c: 1, date: d(2), time: '10:30', title: 'Culto Divino', who: 'Predicadora Demo' });
add({ kind: 'event', c: 0, date: d(1), time: '19:00', title: 'Reunión de oración', who: 'Equipo Demo', ministries: ['Ministerio de la mujer'] });
add({ kind: 'event', c: 2, date: d(4), time: '16:00', title: 'Actividad juvenil', who: 'Líder Demo' });
add({ kind: 'reception', c: 0, date: d(2), title: 'Recepción', team: [{ role: 'Diácono', name: 'Diácono Demo', phone: '' }, { role: 'Diaconisa', name: 'Diaconisa Demo', phone: '' }] });

const invite = crypto.randomBytes(9).toString('base64url');
db.prepare('INSERT INTO users(email,name,church,position,status,admin,invite) VALUES(?,?,?,?,?,?,?)').run('admin@pastoralia.test', 'Admin Demo', 0, 'Administrador', 'Activo', 1, invite);
db.prepare('INSERT INTO users(email,name,church,position,status,invite) VALUES(?,?,?,?,?,?)').run('anciano@pastoralia.test', 'Anciano Demo Uno', 0, 'Anciano', 'Activo', 'demo-invite-1');
console.log('Sembrado OK.\nAdmin: admin@pastoralia.test  código de invitación:', invite, '\n(En /ingresar activa con ese código y una contraseña de 10+ caracteres.)');
