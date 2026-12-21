// Entorno de pruebas: Postgres real (PGlite) con migraciones, dos distritos ficticios, reloj controlable
// y un proveedor OpenID Connect simulado que firma id_tokens reales (RS256) y valida PKCE: el flujo de Google se ejecuta completo.
import http from 'node:http';
import crypto from 'node:crypto';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { createDb } from '../src/db.mjs';
import { migrate } from '../src/migrate.mjs';
import { createApp } from '../src/app.mjs';

async function mockIdp(clientId, clientSecret) {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  const idp = { codes: new Map(), next: null, issuer: '' };
  const srv = http.createServer(async (req, res) => {
    const url = new URL(req.url, idp.issuer); const json = (o, c = 200) => { res.writeHead(c, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (url.pathname === '/.well-known/openid-configuration') return json({ issuer: idp.issuer, authorization_endpoint: idp.issuer + '/authorize', token_endpoint: idp.issuer + '/token', jwks_uri: idp.issuer + '/jwks',
      response_types_supported: ['code'], subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['RS256'], token_endpoint_auth_methods_supported: ['client_secret_post'], code_challenge_methods_supported: ['S256'] });
    if (url.pathname === '/jwks') return json({ keys: [jwk] });
    if (url.pathname === '/authorize') {
      const code = crypto.randomBytes(8).toString('hex'); idp.codes.set(code, { nonce: url.searchParams.get('nonce'), challenge: url.searchParams.get('code_challenge'), who: idp.next });
      res.writeHead(302, { location: `${url.searchParams.get('redirect_uri')}?code=${code}&state=${url.searchParams.get('state')}` }); return res.end();
    }
    if (url.pathname === '/token') {
      let b = ''; for await (const c of req) b += c; const f = new URLSearchParams(b); const rec = idp.codes.get(f.get('code')); idp.codes.delete(f.get('code'));
      if (!rec || f.get('client_secret') !== clientSecret) return json({ error: 'invalid_grant' }, 400);
      if (crypto.createHash('sha256').update(f.get('code_verifier') || '').digest('base64url') !== rec.challenge) return json({ error: 'invalid_grant', error_description: 'PKCE' }, 400);
      const w = rec.who, claims = { auth_time: w.noAuthTime ? undefined : (w.authTime ?? Math.floor(Date.now() / 1000)), email: w.email, email_verified: w.email_verified ?? true, name: w.name || w.email.split('@')[0], nonce: rec.nonce, ...(w.hd ? { hd: w.hd } : {}) };
      const idToken = await new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(idp.issuer).setAudience(clientId).setSubject(w.sub || 'sub-' + w.email).setIssuedAt().setExpirationTime('5m').sign(privateKey);
      return json({ access_token: 'at', token_type: 'Bearer', expires_in: 300, id_token: idToken });
    }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); idp.issuer = `http://127.0.0.1:${srv.address().port}`; idp.close = () => srv.close();
  return idp;
}

// Base de datos de prueba aislada. Con TEST_DATABASE_URL usa un servidor PostgreSQL REAL (una base nueva por prueba); sin ella, PGlite.
export async function newDb({ migrated = true } = {}) {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) { const d = await createDb('memory'); if (migrated) await migrate(d); return d; }
  const { default: pg } = await import('pg');
  const admin = new pg.Client({ connectionString: url }); await admin.connect();
  const name = 'pia_t_' + crypto.randomBytes(6).toString('hex'); await admin.query(`CREATE DATABASE ${name}`);
  const u = new URL(url); u.pathname = '/' + name; const d = await createDb(u.href); if (migrated) await migrate(d);
  const close = d.close.bind(d); d.close = async () => { await close(); await admin.query(`DROP DATABASE ${name} WITH (FORCE)`); await admin.end(); };
  return d;
}

export async function boot() {
  const db = await newDb();
  const clock = { t: Date.parse('2026-12-19T12:00:00Z') };
  const cfg = { issuer: '', clientId: 'cid', clientSecret: 'csecret', baseUrl: '', allowedDomains: [], insecure: true };
  const idp = await mockIdp(cfg.clientId, cfg.clientSecret); cfg.issuer = idp.issuer;
  const srv = createApp(db, { now: () => clock.t, authConfig: cfg }); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`; cfg.baseUrl = base;
  // Distritos ficticios. Ids explícitos y estables: A = 0..3, B = 10..11 (la secuencia sigue desde 100).
  await db.query("INSERT INTO district(slug,name) VALUES ('valdivia-sur','Distrito Valdivia Sur'), ('osorno-norte','Distrito Osorno Norte (ficticio)')");
  const dA = (await db.query("SELECT id FROM district WHERE slug='valdivia-sur'"))[0].id, dB = (await db.query("SELECT id FROM district WHERE slug='osorno-norte'"))[0].id;
  const cg = [[0, dA, 'Alborada', 'church'], [1, dA, 'Escuela de Valdivia', 'church'], [2, dA, 'Fe y Esperanza', 'group'], [3, dA, 'Estrella de la Mañana', 'group'], [10, dB, 'Rahue', 'church'], [11, dB, 'Pelluco', 'group']];
  for (const [id, d, n, k] of cg) await db.query('INSERT INTO congregation(id,district_id,name,kind) OVERRIDING SYSTEM VALUE VALUES($1,$2,$3,$4)', [id, d, n, k]);
  await db.query("SELECT setval(pg_get_serial_sequence('congregation','id'), 100)");

  const call = async (path, body, cookie, extra = {}) => {
    const r = await fetch(base + path, { method: extra.method || (body ? 'POST' : 'GET'), redirect: 'manual', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...(extra.headers || {}) }, body: body ? JSON.stringify(body) : undefined });
    const txt = await r.text(); let json = null; try { json = JSON.parse(txt); } catch { /* no json */ }
    return { status: r.status, json, text: txt, headers: r.headers, cookie: r.headers.get('set-cookie')?.split(';')[0] };
  };
  // Ingreso completo por OIDC: /auth/login -> IdP -> /auth/callback. Devuelve la cookie de sesión (o el estado de rechazo).
  const signIn = async (email, claims = {}, { reauth = false } = {}) => {
    idp.next = { email, ...claims };
    const l = await fetch(base + '/auth/login' + (reauth ? '?reauth=1' : ''), { redirect: 'manual' });
    if (l.status !== 302) return { status: l.status };
    const a = await fetch(l.headers.get('location'), { redirect: 'manual' });
    const cb = await fetch(a.headers.get('location'), { redirect: 'manual' });
    return { status: cb.status, cookie: cb.headers.get('set-cookie')?.split(';')[0], callback: a.headers.get('location'), body: await cb.text() };
  };
  const mkUser = async (email, { district = 'valdivia-sur', admin = false, sup = false, congs = [], role = 'coordinador', name } = {}) => {
    const d = district === 'valdivia-sur' ? dA : dB;
    const id = (await db.query('INSERT INTO app_user(district_id,email,name,is_admin,is_super) VALUES($1,$2,$3,$4,$5) RETURNING id', [d, email, name || email.split('@')[0], admin, sup]))[0].id;
    for (const c of congs) await db.query('INSERT INTO membership(user_id,congregation_id,role) VALUES($1,$2,$3)', [id, c, role]);
    return id;
  };
  const user = async (email, opts) => {
    await mkUser(email, opts);
    const u = { email, cookie: null, async relogin() { const r = await signIn(email); u.cookie = r.cookie; return r; } };
    await u.relogin(); return u;
  };
  return { db, clock, call, base, idp, cfg, signIn, mkUser, user, srv, close: async () => { srv.close(); idp.close(); await db.close(); } };
}
