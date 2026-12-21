// Protección contra abuso: límite de solicitudes por IP en el ingreso y en las escrituras.
import test from 'node:test';
import assert from 'node:assert/strict';
import { boot } from './helpers.mjs';

const env = await boot(); const { base, user, call, clock } = env;
test.after(() => env.close());

test('AB1 el ingreso se limita por IP (60 por 10 min) y se libera al pasar la ventana', async () => {
  let last = 0; for (let i = 0; i < 70; i++) last = (await fetch(base + '/auth/login', { redirect: 'manual' })).status;
  assert.equal(last, 429);
  const r = await fetch(base + '/auth/login', { redirect: 'manual' }); assert.equal(r.status, 429); assert.equal(r.headers.get('retry-after'), '600');
  assert.equal((await fetch(base + '/api/data')).status, 200, 'la lectura pública no se limita con el ingreso');
  clock.t += 11 * 60e3; assert.equal((await fetch(base + '/auth/login', { redirect: 'manual' })).status, 302, 'pasada la ventana vuelve a funcionar');
});

test('AB2 las escrituras se limitan por IP (300 por minuto)', async () => {
  const u = await user('abuso@t.test', { congs: [0] }); clock.t += 11 * 60e3;
  let blocked = 0; for (let i = 0; i < 320; i++) if ((await call('/api/pastoral', { title: '', date: 'x' }, u.cookie)).status === 429) blocked++;
  assert.ok(blocked >= 15, 'se bloquearon ' + blocked);
  clock.t += 61e3; assert.notEqual((await call('/api/pastoral', { title: '', date: 'x' }, u.cookie)).status, 429);
});
