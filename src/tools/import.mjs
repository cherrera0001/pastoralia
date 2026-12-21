// Importa un export JSON del sistema original ({items:[...]}) como BORRADOR. EN SECO por defecto: no escribe nada sin --apply.
// Uso: node src/tools/import.mjs export.json --district valdivia-sur [--apply] [--replace]
// Reglas: no publica nada; ningún contacto queda publicado (hay que decidirlo persona por persona); no pisa ids existentes salvo --replace.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createDb } from '../db.mjs';
import { KINDS, validDate, validTime } from '../core.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function planImport(db, items, slug) {
  const d = (await db.query('SELECT id FROM district WHERE slug=$1', [slug]))[0]; if (!d) throw new Error('distrito no existe: ' + slug);
  const congs = (await db.query('SELECT id FROM congregation WHERE district_id=$1 ORDER BY id', [d.id])).map((r) => r.id); // el índice del original (0..n) se mapea por orden
  const existing = new Set((await db.query('SELECT id FROM agenda_item')).map((r) => r.id));
  const plan = { create: [], skipExisting: [], replace: [], invalid: [], contactsHeldBack: 0, fixed: [] };
  for (let i of items) {
    const reason = !KINDS.has(i.kind) ? 'tipo desconocido' : congs[i.c] === undefined ? 'sin congregación válida' : (!['elder', 'board'].includes(i.kind) && !validDate(i.date)) ? 'fecha inválida' : !validTime(i.time) ? 'hora inválida' : (i.deleted ? 'eliminado en origen' : null);
    if (reason) { plan.invalid.push({ key: i.key, kind: i.kind, reason }); continue; }
    if (i.end && i.date && i.end < i.date) { plan.fixed.push({ key: i.key, title: i.title, date: i.date, end: i.end }); i = { ...i, end: i.date }; } // fin anterior al inicio: dato corrupto del original
    if (i.phone || i.photo) plan.contactsHeldBack++;
    (existing.has(i.key) ? plan.skipExisting : plan.create).push({ ...i, congregation_id: congs[i.c] });
  }
  return plan;
}
export async function applyImport(db, plan, { replace = false } = {}) {
  let n = 0;
  await db.tx(async (t) => {
    const rows = [...plan.create, ...(replace ? plan.skipExisting : [])];
    for (const i of rows.sort((a, b) => (a.kind === 'elder' ? -1 : 1) - (b.kind === 'elder' ? -1 : 1))) { // ancianos primero (los turnos los referencian)
      const id = UUID.test(i.key || '') ? i.key : undefined;
      const ref = UUID.test(i.ref || '') ? i.ref : null;
      const vals = [i.congregation_id, i.kind, i.date || null, i.end || i.date || null, i.time || '', (i.title || '').slice(0, 160), (i.who || '').slice(0, 160), i.desc || '', i.ministries || [], JSON.stringify(i.team || []), i.phone || '', i.photo || ''];
      const refOk = ref && (await t.query('SELECT 1 x FROM agenda_item WHERE id=$1', [ref])).length ? ref : null;
      if (id) await t.query(`INSERT INTO agenda_item(id,congregation_id,kind,date,end_date,time,title,who,description,ministries,team,phone,photo,ref_item_id) VALUES($13,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$14)
        ON CONFLICT (id) DO UPDATE SET congregation_id=EXCLUDED.congregation_id,date=EXCLUDED.date,end_date=EXCLUDED.end_date,time=EXCLUDED.time,title=EXCLUDED.title,who=EXCLUDED.who,description=EXCLUDED.description,version=agenda_item.version+1`, [...vals, id, refOk]);
      else await t.query('INSERT INTO agenda_item(congregation_id,kind,date,end_date,time,title,who,description,ministries,team,phone,photo,ref_item_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)', [...vals, refOk]);
      n++;
    }
  });
  return n;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), file = args[0], slug = args[args.indexOf('--district') + 1];
  if (!file || args.indexOf('--district') < 0) { console.error('Uso: import.mjs export.json --district <slug> [--apply] [--replace]'); process.exit(1); }
  const j = JSON.parse(fs.readFileSync(file, 'utf8')); const db = await createDb(); const plan = await planImport(db, Array.isArray(j) ? j : j.items, slug);
  console.log(`Plan: ${plan.create.length} nuevos, ${plan.skipExisting.length} ya existen, ${plan.invalid.length} descartados, ${plan.contactsHeldBack} con contacto que NO se publicará.`);
  for (const x of plan.fixed) console.log(`  corregido: "${x.title}" ${x.date}: fin ${x.end} anterior al inicio; se usa el día de inicio`);
  for (const x of plan.invalid.slice(0, 10)) console.log('  descartado:', x.kind, x.key, '-', x.reason);
  if (!args.includes('--apply')) console.log('EN SECO: no se escribió nada. Agrega --apply para importar como borrador.');
  else console.log(`Importados ${await applyImport(db, plan, { replace: args.includes('--replace') })} registros como BORRADOR (sin publicar).`);
  await db.close();
}
