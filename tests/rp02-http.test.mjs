import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

test('live legacy HTTP contract and unified DELETE auth', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'rp02-http-'));
  const listener = net.createServer();
  listener.listen(0, '127.0.0.1'); await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  const file = path.join(root, 'games.json');
  const token = 'rp02-fixture-admin-token';
  await fs.writeFile(file, JSON.stringify({ games: [{ id: 'a', gameId: 42, title: 'Fixture', system: 'Mega Drive', core: 'segaMD', rom: 'missing.bin', public: false }, { id: 'b', title: 'Other', gameId: 43 }] }));
  const child = spawn(process.execPath, ['backend/server.js'], {
    env: { ...process.env, PORT: String(port), CATALOG_FILE: file, ROM_ROOT: root, BIOS_ROOT: root, COVER_ROOT: root,
      PUBLIC_ROOT: root, STATS_FILE: path.join(root, 'stats.json'), ADMIN_TOKEN: token, TRUSTED_PROXY_HOST: '',
      EMULATORJS_WEB_ORIGIN: 'http://127.0.0.1:1', WIKIPEDIA_METADATA: '0' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  t.after(async () => { if (child.exitCode === null) { child.kill(); await once(child, 'exit'); } await fs.rm(root, { recursive: true, force: true }); });
  const ready = new Promise((resolve, reject) => {
    child.stdout.on('data', data => { if (String(data).includes('listening')) resolve(); });
    child.on('exit', code => reject(new Error(`backend exited ${code}`)));
    child.on('error', reject);
  });
  let timer;
  try { await Promise.race([ready, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('backend startup timeout')), 5000); })]); }
  finally { clearTimeout(timer); }
  async function request(url, method='GET', auth=token, body) {
    const response = await fetch(`http://127.0.0.1:${port}${url}`, {
      method, headers: { authorization: `Bearer ${auth}`, ...(body ? {'content-type':'application/json'} : {}) }, body: body && JSON.stringify(body)
    });
    return { status: response.status, body: response.status === 204 ? null : await response.json() };
  }
  assert.deepEqual(await request('/healthz'), { status: 204, body: null });
  assert.deepEqual(await request('/readyz'), { status: 503, body: { ok: false, runtimeReady: false } });
  assert.deepEqual(await request('/api/games'), { status: 200, body: { games: [] } });
  assert.deepEqual(await request('/api/games/a'), { status: 404, body: { error: 'game-not-found' } });
  assert.deepEqual(await request('/api/activity'), { status: 200, body: { online: 0, playing: 0, byGame: {}, current: [], popular7d: [], real: true } });
  const admin = await request('/api/admin/games');
  assert.equal(admin.status, 200);
  assert.equal(admin.body.games[0].gameId, 42);
  assert.equal(admin.body.games[0].public, false);
  assert.equal(admin.body.games[0].publicVisible, false);
  assert.deepEqual(admin.body.games[0].screenshotStatus, { snap: false, title: false });
  const patch = await request('/api/admin/games/b', 'PATCH', token, { title: 'Edited' });
  assert.equal(patch.body.game.title, 'Edited');
  assert.deepEqual(await request('/api/admin/library/a','DELETE'), { status: 200, body: { ok: true, id: 'a', purge: false, removed: [] } });
  assert.deepEqual(await request('/api/admin/library/a','DELETE'), { status: 404, body: { error: 'game-not-found' } });
  for (let i=0; i<8; i++) {
    const route = i%2 ? '/api/admin/library/b' : '/api/admin/games';
    assert.deepEqual(await request(route, i%2 ? 'DELETE' : 'GET', 'bad'), { status: 401, body: {error:'unauthorized'} });
  }
  for (const [route, method] of [['/api/admin/library/b','DELETE'], ['/api/admin/games','GET']]) {
    assert.deepEqual(await request(route,method), { status: 429, body: {error:'too-many-auth-failures'} });
  }
  assert.equal(JSON.parse(await fs.readFile(file,'utf8')).games[0].title, 'Edited');
});
