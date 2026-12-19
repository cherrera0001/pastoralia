// Importa un export JSON del sistema original (formato de /api/data: {items:[...]}) a la base local.
// Uso: node import.mjs export.json     — solo desde un archivo entregado por el dueño de los datos.
import fs from 'node:fs'; import crypto from 'node:crypto'; import { openDb } from './server.mjs';
const file = process.argv[2]; if (!file) { console.error('Uso: node import.mjs export.json'); process.exit(1); }
const j = JSON.parse(fs.readFileSync(file, 'utf8')); const items = Array.isArray(j) ? j : j.items; const db = openDb();
const ins = db.prepare(`INSERT OR REPLACE INTO items(key,kind,c,date,"end",time,title,who,ref,desc,ministries,team,phone,photo,publish_phone,publish_photo,ver,deleted) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
let n = 0; db.exec('BEGIN');
for (const i of items) {
  if (!['talk', 'shift', 'event', 'elder', 'board', 'reception'].includes(i.kind)) continue;
  ins.run(i.key || crypto.randomUUID(), i.kind, i.c ?? null, i.date ?? null, i.end ?? i.date ?? null, i.time || '', i.title || '', i.who || '', i.ref || '', i.desc || '',
    JSON.stringify(i.ministries || []), JSON.stringify(i.team || []), i.phone || '', i.photo || '', i.publishPhone === false ? 0 : 1, i.publishPhoto === false ? 0 : 1, i.ver || 1, i.deleted ? 1 : 0); n++;
}
db.exec('COMMIT'); console.log(`Importados ${n} registros.`);
