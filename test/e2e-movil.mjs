// Recorrido completo en NAVEGADOR REAL (Chrome, viewport móvil 390x844) vía protocolo DevTools. Uso: node test/e2e-movil.mjs
// rechaza (responsable) -> propone reemplazo (coordinador) -> acepta (reemplazo) -> publica (publicador) -> la comunidad lo ve.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { boot } from './helpers.mjs';

const env = await boot(); const { call, user, base } = env;
const adm = await user('adm@t.test', { admin: true, name: 'Administrador' });
const coord = await user('coord@t.test', { congs: [0], name: 'Coordinadora' }), pub = await user('pub@t.test', { congs: [0], role: 'publicador', name: 'Publicador' });
const r1 = await user('r1@t.test', { name: 'Responsable Uno' }), r3 = await user('r3@t.test', { name: 'Reemplazo Tres' });
const item = (await call('/api/data', { kind: 'talk', c: 0, date: '2026-12-26', time: '10:00', title: 'Culto E2E', who: 'Titular' }, coord.cookie)).json.key;
await call('/api/publish', { congregation: 0, action: 'publish' }, pub.cookie);
await call('/api/assignments', { item_key: item, assignee: 'r1@t.test' }, coord.cookie);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pia-chrome-')), port = 9300 + Math.floor(Math.random() * 500);
const chrome = spawn('google-chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws; for (let i = 0; i < 50 && !ws; i++) { try { const t = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); ws = t.find((x) => x.type === 'page')?.webSocketDebuggerUrl; } catch { await sleep(200); } }
const sock = new WebSocket(ws); await new Promise((r) => (sock.onopen = r));
let id = 0; const pend = new Map(); sock.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } };
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); sock.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); return r.result?.result?.value; };
const until = async (expr, what, ms = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await ev(expr)) return; await sleep(120); } throw new Error('tiempo agotado esperando: ' + what + ' · pantalla: ' + String(await ev('document.body.innerText')).slice(0, 300)); };
const click = (text) => ev(`(()=>{const b=[...document.querySelectorAll('button,a')].find(x=>x.textContent.trim().startsWith(${JSON.stringify(text)})&&!x.disabled);if(b){b.click();return true}return false})()`);
const clickIn = async (text) => { await until(`[...document.querySelectorAll('dialog[open] button')].some(x=>x.textContent.trim().startsWith(${JSON.stringify(text)})&&!x.disabled)`, 'botón de diálogo «' + text + '»'); await ev(`[...document.querySelectorAll('dialog[open] button')].find(x=>x.textContent.trim().startsWith(${JSON.stringify(text)})).click()`); };
const clickOk = async (text) => { await until(`[...document.querySelectorAll('button,a')].some(x=>x.textContent.trim().startsWith(${JSON.stringify(text)})&&!x.disabled)`, 'botón «' + text + '»'); await click(text); };
const open = async (url, sess) => { await send('Network.clearBrowserCookies'); if (sess) await send('Network.setCookie', { name: 'sid', value: sess.cookie.split('=')[1], url: base }); await send('Page.navigate', { url }); await until("document.readyState==='complete' && !document.body.innerText.includes('Cargando…')", 'carga ' + url); };
const shot = async (name) => { const r = await send('Page.captureScreenshot', { format: 'png' }); const p = path.join(os.tmpdir(), name); fs.writeFileSync(p, Buffer.from(r.result.data, 'base64')); return p; };
await send('Page.enable'); await send('Network.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
const shots = [];
try {
  // 1) el responsable rechaza desde el móvil
  await open(`${base}/?vista=asignaciones`, r1); await until("document.body.innerText.includes('Culto E2E')", 'asignación visible');
  shots.push(await shot('e2e-1-asignacion.png')); await clickOk('No puedo'); await until("document.body.innerText.includes('Rechazada')", 'estado Rechazada');
  // 2) el coordinador ve el caso y propone reemplazo
  await open(`${base}/?vista=coordinacion`, coord); await until("document.body.innerText.includes('Culto E2E')", 'caso visible'); shots.push(await shot('e2e-2-coordinacion.png'));
  await clickOk('Proponer reemplazo'); await until("document.querySelector('dialog select')", 'diálogo de reemplazo');
  await ev("(()=>{const s=document.querySelector('dialog select');s.value='r3@t.test';s.dispatchEvent(new Event('change'))})()"); await clickIn('Proponer');
  await until("!document.querySelector('dialog[open]') && document.body.innerText.includes('→ Reemplazo Tres: propuesta')", 'propuesta registrada en la mesa de coordinación');
  // 3) el reemplazo acepta
  await open(`${base}/?vista=asignaciones`, r3); await clickOk('Aceptar'); await until("document.body.innerText.includes('Confirmada')", 'estado Confirmada');
  // 4) la comunidad AÚN no lo ve (publicada = vigente anterior)
  await open(`${base}/?vista=lectura&semana=2026-12-21`); await until("document.body.innerText.includes('Culto E2E')", 'agenda pública');
  assert.ok(!(await ev('document.body.innerText')).includes('Reemplazo Tres'), 'antes de publicar no debe verse el reemplazo');
  // 5) el publicador revisa el borrador y publica
  await open(`${base}/?vista=lectura&semana=2026-12-21`, pub); await clickOk('Ver borrador y editar'); await until("document.body.innerText.includes('BORRADOR')", 'modo borrador');
  assert.ok((await ev('document.body.innerText')).includes('Reemplazo Tres'), 'el borrador sí muestra al reemplazo');
  await clickOk('Publicar cambios'); await until("document.querySelector('dialog')", 'diálogo de publicación'); await clickIn('Publicar ahora');
  await until("!document.querySelector('dialog[open]')", 'cierre del diálogo');
  // 6) la comunidad ya lo ve, en móvil, y sin horizontal overflow
  await open(`${base}/?vista=lectura&semana=2026-12-21`); await until("document.body.innerText.includes('Reemplazo Tres')", 'publicado visible');
  assert.ok(await ev('document.documentElement.scrollWidth <= window.innerWidth + 1'), 'sin desborde horizontal en 390 px');
  shots.push(await shot('e2e-3-publico.png'));
  const data = (await call('/api/data')).json; assert.equal(data.items.find((i) => i.key === item).who, 'Reemplazo Tres');
  // 7) el administrador invita y revoca desde la pantalla «Usuarios y accesos» (móvil)
  await open(`${base}/?vista=admin`, adm); await clickOk('+ Invitar persona'); await until("document.querySelector('dialog[open] input')", 'diálogo de invitación');
  await ev(`(()=>{const set=(el,v)=>{el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}))};const i=[...document.querySelectorAll('dialog[open] input')];set(i[0],'Persona Nueva');set(i[1],'nueva@t.test');const cb=document.querySelector('dialog[open] input[type=checkbox]');cb.checked=true;cb.dispatchEvent(new Event('change',{bubbles:true}))})()`);
  await clickIn('Invitar'); await until("document.body.innerText.includes('nueva@t.test') && document.body.innerText.includes('Pendiente')", 'invitación pendiente en la lista');
  shots.push(await shot('e2e-4-accesos.png'));
  assert.equal((await call('/api/admin', null, adm.cookie)).json.users.find((x) => x.email === 'nueva@t.test').state, 'pendiente');
  await ev("window.confirm=()=>true"); await clickOk('Cancelar invitación'); await until("document.body.innerText.includes('Revocado')", 'invitación cancelada → revocado');
  console.log('E2E MÓVIL OK · capturas:', shots.join(' '));
} catch (e) { console.error('E2E FALLÓ:', e.message); shots.push(await shot('e2e-fallo.png')); console.error('captura:', shots.at(-1)); process.exitCode = 1; }
finally {
  sock.close(); await env.close();
  const exited = new Promise((r) => chrome.once('exit', r)); chrome.kill(); await Promise.race([exited, sleep(5000)]); // esperar a que Chrome suelte el perfil
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* la limpieza de /tmp no es un fallo de la prueba */ }
}
