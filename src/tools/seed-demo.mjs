// Datos 100 % SINTÉTICOS para desarrollo y demostración (ninguna persona real). Uso: DATABASE_URL=… node src/tools/seed-demo.mjs [slug]
import { fileURLToPath } from 'node:url';
import { createDb } from '../db.mjs';
import { migrate } from '../migrate.mjs';
import { createCore } from '../core.mjs';

export async function seedDemo(db, slug = 'demo') {
  const d = (await db.query("INSERT INTO district(slug,name,org) VALUES($1,'Distrito Demo (ficticio)','Organización de ejemplo') RETURNING id", [slug]))[0].id;
  const cg = {}; for (const [n, c, k] of [['Iglesia Norte', '#3979dc', 'church'], ['Iglesia Sur', '#149982', 'church'], ['Grupo Este', '#e18b30', 'group'], ['Grupo Oeste', '#9468d3', 'group']])
    cg[n] = (await db.query('INSERT INTO congregation(district_id,name,color,kind) VALUES($1,$2,$3,$4) RETURNING id', [d, n, c, k]))[0].id;
  const day = (off) => { const x = new Date(Date.UTC(2026, 11, 21 + off)); return x.toISOString().slice(0, 10); }; // semana del 21 de dic. de 2026
  const add = (c, o) => db.query('INSERT INTO agenda_item(congregation_id,kind,date,end_date,time,title,who) VALUES($1,$2,$3,$4,$5,$6,$7)', [cg[c], o.kind, o.date ?? null, o.end ?? o.date ?? null, o.time ?? '', o.title ?? '', o.who ?? '']);
  await add('Iglesia Norte', { kind: 'elder', who: 'Anciano Ejemplo Uno' }); await add('Iglesia Sur', { kind: 'elder', who: 'Anciano Ejemplo Dos' });
  await add('Grupo Este', { kind: 'board', title: 'Directora Ejemplo Tres' });
  for (const c of ['Iglesia Norte', 'Iglesia Sur']) await add(c, { kind: 'shift', date: day(0), end: day(6), who: c === 'Iglesia Norte' ? 'Anciano Ejemplo Uno' : 'Anciano Ejemplo Dos' });
  await add('Iglesia Norte', { kind: 'talk', date: day(5), time: '10:00', title: 'Culto de ejemplo', who: 'Predicador Ejemplo' });
  await add('Iglesia Sur', { kind: 'talk', date: day(5), time: '10:30', title: 'Culto de ejemplo', who: 'Predicadora Ejemplo' });
  await add('Iglesia Norte', { kind: 'event', date: day(2), time: '19:00', title: 'Reunión de oración (ejemplo)', who: 'Equipo Ejemplo' });
  await add('Grupo Este', { kind: 'event', date: day(3), time: '16:00', title: 'Actividad de grupo (ejemplo)', who: 'Líder Ejemplo' });
  const core = createCore(db); for (const id of Object.values(cg)) await core.publishSnapshot(id, null, 'publish'); // queda publicado: se ve sin iniciar sesión
  return { district: slug, congregations: cg };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) { const db = await createDb(); await migrate(db); console.log('Demo sembrada:', JSON.stringify(await seedDemo(db, process.argv[2] || 'demo'))); await db.close(); }
