// Capa de datos: PostgreSQL real en producción (pg) y PGlite (Postgres compilado a WASM) en desarrollo y pruebas.
// Interfaz única: db.query(sql, params) -> filas · db.tx(async (t) => ...) con t.query · db.close()
const DATE_OID = 1082; // las columnas `date` se devuelven como 'YYYY-MM-DD' (texto), sin husos horarios

export async function createDb(url = process.env.DATABASE_URL) {
  if (!url || url === 'memory') {
    const { PGlite } = await import('@electric-sql/pglite');
    const pg = new PGlite({ parsers: { [DATE_OID]: (v) => v } });
    await pg.waitReady;
    const wrap = (c) => ({ query: async (sql, p = []) => (await c.query(sql, p)).rows });
    return { ...wrap(pg), exec: (sql) => pg.exec(sql), tx: (fn) => pg.transaction((t) => fn(wrap(t))), close: () => pg.close(), kind: 'pglite' };
  }
  const { default: pg } = await import('pg');
  pg.types.setTypeParser(DATE_OID, (v) => v);
  const pool = new pg.Pool({ connectionString: url, max: 10, ssl: process.env.PGSSL === '1' ? { rejectUnauthorized: false } : undefined });
  // Sin este manejador, un reinicio o conmutación de Postgres (error en un cliente inactivo) tumba el proceso.
  pool.on('error', (e) => console.error('[pg] error en conexión inactiva:', e.message));
  const wrap = (c) => ({ query: async (sql, p = []) => (await c.query(sql, p)).rows });
  return {
    ...wrap(pool), exec: (sql) => pool.query(sql), kind: 'postgres', close: () => pool.end(),
    async tx(fn) {
      const c = await pool.connect();
      try { await c.query('BEGIN'); const r = await fn(wrap(c)); await c.query('COMMIT'); return r; }
      catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
    },
  };
}
