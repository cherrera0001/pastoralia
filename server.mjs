// Arranque: migra la base, crea el primer distrito/administrador si hace falta y sirve la aplicación.
import { createDb } from './src/db.mjs';
import { migrate } from './src/migrate.mjs';
import { createApp } from './src/app.mjs';
import { authFromEnv } from './src/auth.mjs';

const SEED = [['Alborada', '#3979dc', 'church'], ['Escuela de Valdivia', '#149982', 'church'], ['Fe y Esperanza', '#e18b30', 'group'], ['Estrella de la Mañana', '#9468d3', 'group']];

export async function bootstrap(db, env = process.env) {
  if ((await db.query('SELECT 1 x FROM app_user LIMIT 1')).length || !env.BOOTSTRAP_ADMIN_EMAIL) return false;
  const slug = env.BOOTSTRAP_DISTRICT_SLUG || 'valdivia-sur';
  let d = (await db.query('SELECT id FROM district WHERE slug=$1', [slug]))[0];
  if (!d) {
    d = (await db.query('INSERT INTO district(slug,name,org) VALUES($1,$2,$3) RETURNING id', [slug, env.BOOTSTRAP_DISTRICT_NAME || 'Distrito Valdivia Sur', 'Iglesia Adventista del Séptimo Día']))[0];
    if (env.BOOTSTRAP_SEED_CONGREGATIONS !== '0') for (const [n, c, k] of SEED) await db.query('INSERT INTO congregation(district_id,name,color,kind) VALUES($1,$2,$3,$4)', [d.id, n, c, k]);
  }
  await db.query('INSERT INTO app_user(district_id,email,name,is_admin,is_super) VALUES($1,$2,$3,true,true)', [d.id, env.BOOTSTRAP_ADMIN_EMAIL.trim().toLowerCase(), 'Administrador']);
  return true;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const db = await createDb();
  console.log('Migraciones:', (await migrate(db)).join(', ') || 'al día');
  if (await bootstrap(db)) console.log('Administrador inicial registrado (ingresa con su cuenta de Google).');
  const cfg = authFromEnv();
  if (!cfg) console.warn('AVISO: sin GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET/PUBLIC_URL no hay ingreso: la agenda es solo de lectura.');
  const port = Number(process.env.PORT || 3000);
  createApp(db, { authConfig: cfg }).listen(port, '0.0.0.0', () => console.log(`PastoralIA en http://localhost:${port} (${db.kind})`));
}
