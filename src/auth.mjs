// Identidad delegada en Google (OpenID Connect, flujo de código + PKCE) con openid-client. Sin contraseñas ni segundo factor propios.
// El segundo factor lo exige la cuenta de Google (en Workspace lo impone el administrador del dominio).
import crypto from 'node:crypto';
import * as oidc from 'openid-client';
import { sha, POLICY } from './core.mjs';

const GOOGLE = 'https://accounts.google.com';

export function authFromEnv(env = process.env) {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.PUBLIC_URL) return null;
  return { issuer: env.OIDC_ISSUER || GOOGLE, clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET, baseUrl: env.PUBLIC_URL.replace(/\/$/, ''),
    allowedDomains: (env.GOOGLE_ALLOWED_HD || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean), insecure: env.OIDC_INSECURE === '1' };
}

export function createAuth(core, cfg) {
  const { db, now } = core;
  let configP;
  const config = () => (configP ||= oidc.discovery(new URL(cfg.issuer), cfg.clientId, cfg.clientSecret, undefined, cfg.insecure ? { execute: [oidc.allowInsecureRequests] } : undefined));
  const redirectUri = () => cfg.baseUrl + '/auth/callback'; // se lee al usarlo (la URL pública puede fijarse después de escuchar)

  async function startLogin({ reauth = false } = {}) {
    const c = await config();
    const state = oidc.randomState(), nonce = oidc.randomNonce(), verifier = oidc.randomPKCECodeVerifier();
    const challenge = await oidc.calculatePKCECodeChallenge(verifier);
    await db.query("DELETE FROM oidc_flow WHERE created_at < $1", [new Date(now() - 10 * 60e3).toISOString()]);
    await db.query('INSERT INTO oidc_flow(state,verifier,nonce,created_at,reauth) VALUES($1,$2,$3,$4,$5)', [state, verifier, nonce, new Date(now()).toISOString(), reauth]);
    return oidc.buildAuthorizationUrl(c, { redirect_uri: redirectUri(), scope: 'openid email profile', state, nonce, code_challenge: challenge, code_challenge_method: 'S256', prompt: reauth ? 'login' : 'select_account' }).href; // prompt=login: Google vuelve a pedir credenciales (no emite auth_time, por eso no se usa max_age)
  }

  // Devuelve { ok, token } | { ok:false, code, message }. El usuario debe estar registrado de antemano por un administrador.
  async function finishLogin(reqUrl) {
    const url = new URL(reqUrl, cfg.baseUrl);
    const state = url.searchParams.get('state');
    const flow = state && (await db.query('DELETE FROM oidc_flow WHERE state=$1 RETURNING *', [state]))[0]; // un solo uso
    if (!flow || new Date(flow.created_at).getTime() < now() - 10 * 60e3) return { ok: false, code: 400, message: 'inicio de sesión vencido o inválido' };
    let claims;
    try {
      const tokens = await oidc.authorizationCodeGrant(await config(), new URL(redirectUri() + url.search), { pkceCodeVerifier: flow.verifier, expectedState: state, expectedNonce: flow.nonce, idTokenExpected: true });
      claims = tokens.claims();
    } catch (e) { console.error('[auth] falló el intercambio con el proveedor:', e.name, e.message, e.code || ''); return { ok: false, code: 401, message: 'Google no confirmó la identidad' }; }
    // Si el proveedor informa auth_time, debe ser reciente; Google no lo informa y se confía en prompt=login.
    if (flow.reauth && claims?.auth_time && Date.now() / 1000 - claims.auth_time > 300) return { ok: false, code: 401, message: 'la verificación de identidad no es reciente' };
    if (!claims?.email || claims.email_verified !== true) return { ok: false, code: 403, message: 'el correo de Google no está verificado' };
    if (cfg.allowedDomains.length && !cfg.allowedDomains.includes(String(claims.hd || '').toLowerCase())) return { ok: false, code: 403, message: 'dominio no permitido' };
    const u = (await db.query('SELECT * FROM app_user WHERE lower(email)=lower($1)', [claims.email]))[0];
    // Sin autorregistro: solo entra quien tiene una invitación vigente o un acceso activo registrado por un administrador.
    if (!u || !['Activo', 'Pendiente'].includes(u.status)) return { ok: false, code: 403, message: 'tu cuenta no tiene acceso; pide al administrador que registre tu correo' };
    if (u.status === 'Pendiente' && new Date(u.invite_expires_at).getTime() < now()) return { ok: false, code: 403, message: 'tu invitación venció; pide al administrador que la reenvíe' };
    if (u.google_sub && u.google_sub !== claims.sub) return { ok: false, code: 403, message: 'esta cuenta ya está enlazada a otra identidad de Google' };
    if (!u.google_sub) await db.query('UPDATE app_user SET google_sub=$1 WHERE id=$2', [claims.sub, u.id]); // enlace en el primer ingreso
    if (u.status === 'Pendiente') { await db.query("UPDATE app_user SET status='Activo', accepted_at=$1, invite_expires_at=NULL WHERE id=$2", [new Date(now()).toISOString(), u.id]); await core.audit(u, 'Aceptó invitación', u.email, u.district_id); }
    await db.query('UPDATE app_user SET last_login_at=$1 WHERE id=$2', [new Date(now()).toISOString(), u.id]);
    const token = crypto.randomBytes(32).toString('base64url');
    await db.query('INSERT INTO session(token_hash,user_id,created_at,expires_at,auth_at) VALUES($1,$2,$3,$4,$5)', [sha(token), u.id, new Date(now()).toISOString(), new Date(now() + POLICY.sessionHours * 3600e3).toISOString(), new Date(now()).toISOString()]);
    await core.audit(u, flow.reauth ? 'Reautenticó' : 'Inició sesión', '', u.district_id);
    return { ok: true, token };
  }

  const userFromToken = async (token) => {
    if (!token) return null;
    const r = (await db.query(`SELECT u.*, s.auth_at FROM session s JOIN app_user u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at > $2 AND u.status='Activo'`, [sha(token), new Date(now()).toISOString()]))[0];
    return r || null; // suspendido/revocado => solo vista pública, de inmediato
  };
  const logout = (token) => db.query('DELETE FROM session WHERE token_hash=$1', [sha(token)]);
  return { startLogin, finishLogin, userFromToken, logout };
}
