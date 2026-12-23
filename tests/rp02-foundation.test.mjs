import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAdminGuard } from '../backend/admin-auth.js';
import { createCatalogRepository, createStatsRepository } from '../backend/json-repository.js';
import { createLibraryDelete } from '../backend/library-delete.js';

const token = 'fixture-token-not-a-secret';
const req = (supplied, ip = '10.0.0.5', forwarded) => ({
  socket: { remoteAddress: ip }, headers: { authorization: `Bearer ${supplied}`, 'x-real-ip': forwarded }
});
test('auth accumulates eight failures, blocks all credentials, expires and resets window', async () => {
  let time = 0;
  const guard = createAdminGuard({ token, now: () => time });
  for (let i = 0; i < 8; i++) assert.equal((await guard.authorize(req('wrong'))).status, 401);
  assert.equal((await guard.authorize(req(token))).status, 429);
  assert.equal(await guard.authorize(req(token, '10.0.0.6')), null);
  time += 15 * 60_000;
  assert.equal(await guard.authorize(req(token)), null);
  for (let i = 0; i < 7; i++) await guard.authorize(req('wrong'));
  time += 10 * 60_000;
  assert.equal((await guard.authorize(req('wrong'))).status, 401);
  assert.equal(await guard.authorize(req(token)), null);
  assert.equal((await createAdminGuard({ token: '' }).authorize(req(token))).status, 503);
});
test('proxy header is accepted only from resolved configured peer; legacy header works', async () => {
  const guard = createAdminGuard({ token, trustedProxyHost: 'web', resolve: async () => [{ address: '10.0.0.2' }] });
  for (let i = 0; i < 8; i++) await guard.authorize(req('wrong', '10.0.0.5', `192.0.2.${i+1}`));
  assert.equal((await guard.authorize(req(token, '10.0.0.5', '192.0.2.99'))).status, 429);
  assert.equal(await guard.authorize(req(token, '10.0.0.2', '192.0.2.99')), null);
  assert.equal(await guard.authorize({ socket: { remoteAddress: '10.0.0.3' }, headers: { 'x-admin-token': token } }), null);
});
async function fixture(t, io = fs) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'rp02-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'games.json'), romRoot = path.join(root, 'roms'), coverRoot = path.join(root, 'covers');
  await fs.mkdir(romRoot); await fs.mkdir(coverRoot);
  await fs.writeFile(path.join(romRoot, 'a.bin'), 'rom');
  await fs.writeFile(path.join(coverRoot, 'a.png'), 'cover');
  await fs.writeFile(file, JSON.stringify({ custom: 'preserved', games: [{ id: 'a', rom: 'a.bin', cover: '/covers/library/a.png' }, { id: 'b' }] }));
  const repository = createCatalogRepository(file, { io });
  const remove = createLibraryDelete({ repository, romRoot, coverRoot, io });
  return { root, repository, remove, file, romRoot, coverRoot };
}
test('concurrent patch and delete retain unrelated writes and legacy success response', async t => {
  const { repository, remove, romRoot, coverRoot } = await fixture(t);
  const edit = repository.mutate(async data => {
    await new Promise(resolve => setTimeout(resolve, 15));
    data.games[1].title = 'changed';
  });
  const deleted = remove('a', true);
  await edit;
  assert.deepEqual(await deleted, { ok: true, id: 'a', purge: true, removed: ['rom:a.bin', 'cover:a.png'] });
  assert.deepEqual(await repository.read(), { custom: 'preserved', games: [{ id: 'b', title: 'changed' }] });
  assert.deepEqual(await fs.readdir(romRoot), []);
  assert.deepEqual(await fs.readdir(coverRoot), []);
  await assert.rejects(remove('a', false), { status: 404 });
});
test('no purge, demo and shared assets retain files', async t => {
  const { repository, remove, romRoot, coverRoot } = await fixture(t);
  await repository.mutate(data => { data.games[1].rom = 'a.bin'; data.games[1].cover = '/covers/library/a.png'; });
  assert.deepEqual((await remove('a', true)).removed, []);
  assert.deepEqual((await remove('b', false)).removed, []);
  await repository.mutate(data => data.games.push({ id: 'demo', demo: true, rom: 'a.bin' }));
  assert.deepEqual((await remove('demo', true)).removed, []);
  assert.equal(await fs.readFile(path.join(romRoot, 'a.bin'), 'utf8'), 'rom');
  assert.equal(await fs.readFile(path.join(coverRoot, 'a.png'), 'utf8'), 'cover');
});
test('failed catalog rename restores staged files; queue remains writable', async t => {
  let fail = true;
  const io = { ...fs, rename: async (from, to) => {
    if (fail && to.endsWith('games.json')) throw Object.assign(new Error('disk fault'), { code: 'EIO' });
    return fs.rename(from, to);
  } };
  const { repository, remove, romRoot, coverRoot, root } = await fixture(t, io);
  await assert.rejects(remove('a', true), /disk fault/);
  assert.equal((await repository.read()).games.length, 2);
  assert.deepEqual(await fs.readdir(romRoot), ['a.bin']);
  assert.deepEqual(await fs.readdir(coverRoot), ['a.png']);
  assert.deepEqual((await fs.readdir(root)).sort(), ['covers', 'games.json', 'roms']);
  fail = false; await remove('a', true);
  assert.equal((await repository.read()).games.length, 1);
});
test('second asset staging failure rolls back first; symlink parent is not traversed', async t => {
  const io = { ...fs, rename: async (from, to) => {
    if (from.endsWith('a.png')) throw Object.assign(new Error('permission'), { code: 'EACCES' });
    return fs.rename(from, to);
  } };
  const { repository, remove, root, romRoot } = await fixture(t, io);
  await assert.rejects(remove('a', true), /permission/);
  assert.equal((await repository.read()).games.length, 2);
  assert.equal(await fs.readFile(path.join(romRoot, 'a.bin'), 'utf8'), 'rom');
  await fs.symlink(root, path.join(romRoot, 'link'));
  await fs.writeFile(path.join(root, 'outside.bin'), 'keep');
  await repository.mutate(data => { data.games[0].rom = 'link/outside.bin'; data.games[0].cover = ''; });
  assert.deepEqual((await remove('a', true)).removed, []);
  assert.equal(await fs.readFile(path.join(root, 'outside.bin'), 'utf8'), 'keep');
});
test('statistics serialize and refuse corrupt input rather than overwrite', async t => {
  const { root } = await fixture(t);
  const file = path.join(root, 'stats.json');
  const repo = createStatsRepository(file);
  await Promise.all(['a','b'].map(gameId => repo.mutate(data => data.launches.push({ gameId, ts: Date.now() }))));
  assert.equal((await repo.read()).launches.length, 2);
  await fs.writeFile(file, '{broken');
  await assert.rejects(repo.mutate(data => data.launches.push({ gameId: 'c', ts: Date.now() })));
  assert.equal(await fs.readFile(file, 'utf8'), '{broken');
});
