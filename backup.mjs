// Copia consistente de la base: node backup.mjs [destino]   (restaurar = reemplazar data.db con la copia, con el servidor detenido)
import { openDb } from './server.mjs'; import fs from 'node:fs';
const dest = process.argv[2] || `backup-${new Date().toISOString().slice(0, 10)}.db`; const db = openDb();
fs.rmSync(dest, { force: true }); db.exec(`VACUUM INTO '${dest.replaceAll("'", "''")}'`); console.log('Respaldo en', dest);
