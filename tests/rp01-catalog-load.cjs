'use strict';

// Only the disposable, loopback Runtime Browser Smoke checkout is supported.
// Replaces the CI runtime catalog temporarily, then restores its exact bytes.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');

const origin = 'http://retro.localhost:18091';
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const round = n => Math.round(n * 100) / 100;
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const sizes = [30, 100, 500];
const concurrencyLevels = [1, 4];
const catalogPath = 'catalog/runtime-games.json';
const digestIds = games => hash(JSON.stringify(games.map(g => g.id).sort()));

async function get(endpoint, expected = 200) {
  const start = performance.now();
  const res = await fetch(origin + endpoint, { redirect: 'error',
    signal: AbortSignal.timeout(20000), cache: 'no-store' });
  const bytes = await res.arrayBuffer();
  const ms = performance.now() - start;
  assert.equal(res.status, expected, endpoint + ' HTTP status');
  return { ms: round(ms), bytes: bytes.byteLength,
    value: bytes.byteLength ? JSON.parse(Buffer.from(bytes).toString()) : null };
}
async function writeCatalog(bytes, mode) {
  const tmp = catalogPath + '.' + crypto.randomUUID() + '.tmp';
  try {
    await fs.writeFile(tmp, bytes, { flag: 'wx', mode });
    await fs.chmod(tmp, mode);
    await fs.rename(tmp, catalogPath);
  } finally {
    await fs.rm(tmp, { force: true });
  }
}
function compose(args, timeout = 60000) {
  return execFileSync('docker', ['compose', ...args], {
    encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'pipe']
  }).trim();
}
function stats() {
  const ids = compose(['ps', '-q', 'backend', 'metadata', 'web']).split(/\s+/);
  assert.equal(ids.length, 3);
  return execFileSync('docker', ['stats', '--no-stream', '--format',
    '{{json .}}', ...ids], { encoding: 'utf8', timeout: 30000 })
    .trim().split('\n').map(line => JSON.parse(line));
}
async function coldBackend() {
  compose(['restart', 'backend']);
  for (let i = 0; i < 30; i++) {
    try { await get('/healthz', 204); return; }
    catch { await pause(500); }
  }
  throw Error('Restarted fixture backend did not become live');
}
function summary(samples, concurrency, intervalMs) {
  const times = samples.map(x => x.ms).sort((a, b) => a - b);
  const q = p => times[Math.ceil(times.length * p) - 1];
  return { count: times.length, concurrency, intervalMs,
    p50Ms: q(.5), p95Ms: q(.95), maxMs: times.at(-1),
    meanBytes: Math.round(samples.reduce((n, x) => n + x.bytes, 0) / times.length),
    samplesMs: samples.map(x => x.ms) };
}
async function measure(endpoint, validate, concurrency) {
  const samples = [];
  const intervalMs = 250;
  // 4 requests per batch at most, <=16 requests/s on average; no rate-limit bypass.
  // Batch completion is awaited before the next batch; every response is checked.
  for (let i = 0; i < 20; i += concurrency) {
    const batch = await Promise.allSettled(Array.from({ length: concurrency }, () => get(endpoint)));
    // Drain every in-flight request before failing and restoring the catalog.
    for (const result of batch) {
      if (result.status === 'rejected') throw result.reason;
      validate(result.value.value);
      samples.push(result.value);
    }
    await pause(intervalMs);
  }
  return summary(samples, concurrency, intervalMs);
}
async function main() {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.RP01_DISPOSABLE_FIXTURE, '1');
  assert.equal(process.env.RETRO_PORTAL_URL, origin);
  assert.equal(await fs.realpath(process.cwd()), await fs.realpath(process.env.GITHUB_WORKSPACE));
  const env = await fs.readFile('.env', 'utf8');
  for (const setting of ['PORT=18091', 'BIND_ADDR=127.0.0.1', 'AUTO_METADATA=0']) {
    assert.ok(env.split(/\r?\n/).includes(setting), 'Not the isolated fixture');
  }
  const output = process.env.RP01_BASELINE_DIR;
  assert.ok(output && path.isAbsolute(output));
  assert.ok(path.resolve(output).startsWith(path.resolve(process.env.RUNNER_TEMP) + path.sep));
  await fs.mkdir(output, { recursive: true, mode: 0o700 });
  const initial = await fs.readFile(catalogPath);
  const file = await fs.lstat(catalogPath);
  assert.ok(file.isFile() && !file.isSymbolicLink());
  const mode = file.mode & 0o777;
  const originalPublic = (await get('/api/games')).value.games;
  const originalIdentity = digestIds(originalPublic);
  const seed = JSON.parse(initial).games.find(g => g.id === 'tank-battle' && g.demo === true);
  assert.ok(seed && seed.rom === 'tank-battle.bin' && seed.core === 'segaMD');
  assert.ok(originalPublic.some(g => g.id === seed.id && g.playable));
  const romRoot = await fs.realpath('games/roms');
  const rom = path.join(romRoot, seed.rom);
  assert.ok((await fs.lstat(rom)).isFile());
  const seedBytes = await fs.readFile(rom);
  assert.ok(seedBytes.length >= 16);
  const report = { schema: 1, kind: 'disposable-ci-catalog-load', complete: false,
    checkout: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    runId: process.env.GITHUB_RUN_ID, seed: 'bundled homebrew, same core and cover; distinct copied ROM paths',
    limitations: ['No commercial ROMs; one core and one shared artwork', 'Cold means backend process/cache restart, not cold OS disk cache',
      'Docker stats are point samples after load, not peak CPU/RAM', 'No production traffic or physical device inference'],
    profiles: [] };
  const reportPath = path.join(output, 'catalog-load.json');
  const persist = () => fs.writeFile(reportPath, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
  const directory = await fs.mkdtemp(path.join(romRoot, 'rp01-load-'));
  try {
    // mkdtemp defaults to 0700; the separate Nginx worker must traverse
    // this disposable directory, just like the normal ROM library.
    await fs.chmod(directory, 0o755);
    const fixtures = [];
    for (let i = 1; i <= Math.max(...sizes); i++) {
      const suffix = String(i).padStart(4, '0');
      const name = 'fixture-' + suffix + '.bin';
      await fs.copyFile(rom, path.join(directory, name));
      await fs.chmod(path.join(directory, name), 0o644);
      fixtures.push({ ...seed, id: 'rp01-load-' + suffix, gameId: 900000 + i,
        title: 'Synthetic catalog fixture ' + suffix, rom: path.basename(directory) + '/' + name,
        enabled: true, public: true, featured: false, demo: true, bios: [],
        sort: i, screenshots: [], description: 'Deterministic homebrew catalog benchmark.' });
    }
    for (const size of sizes) {
      const games = fixtures.slice(0, size);
      const ids = digestIds(games);
      const validateCatalog = value => {
        assert.ok(Array.isArray(value.games));
        assert.equal(value.games.length, size);
        assert.equal(digestIds(value.games), ids);
        assert.ok(value.games.every(g => g.playable === true && g.public === true && g.publicVisible === true));
      };
      const validateActivity = value => {
        assert.equal(value.real, true);
        assert.ok(Array.isArray(value.current) && Array.isArray(value.popular7d));
      };
      await writeCatalog(Buffer.from(JSON.stringify({ games })), mode);
      const profile = { size, repeats: [], cold: [] };
      report.profiles.push(profile);
      for (let repeat = 1; repeat <= 2; repeat++) {
        // No /readyz before cold request: healthz does not fill runtime cache.
        await coldBackend();
        const cold = await get('/api/games');
        validateCatalog(cold.value);
        profile.cold.push({ repeat, ms: cold.ms, bytes: cold.bytes });
        const ready = await get('/readyz');
        assert.equal(ready.value.ok, true);
        assert.equal(ready.value.runtimeReady, true);
        const detail = await get('/api/games/' + games[0].id);
        assert.equal(detail.value.game.id, games[0].id);
        const rangeUrl = new URL(detail.value.game.romUrl, origin);
        assert.equal(rangeUrl.origin, origin);
        assert.ok(rangeUrl.pathname.startsWith('/roms/' + path.basename(directory) + '/'));
        const range = await fetch(rangeUrl, { headers: { Range: 'bytes=0-15' },
          signal: AbortSignal.timeout(10000), redirect: 'error' });
        assert.equal(range.status, 206);
        assert.equal(range.headers.get('content-range'), 'bytes 0-15/' + seedBytes.length);
        assert.deepEqual(Buffer.from(await range.arrayBuffer()), seedBytes.subarray(0, 16));
        const results = [];
        for (const concurrency of concurrencyLevels) {
          const catalog = await measure('/api/games', validateCatalog, concurrency);
          const activity = await measure('/api/activity', validateActivity, concurrency);
          results.push({ concurrency, catalog, activity, resourceAfterLoad: stats() });
          console.log('RP01 load ' + JSON.stringify({ size, repeat, concurrency,
            catalogP95Ms: catalog.p95Ms, activityP95Ms: activity.p95Ms, catalogBytes: catalog.meanBytes }));
        }
        profile.repeats.push({ repeat, results });
        await persist();
      }
    }
  } finally {
    await writeCatalog(initial, mode);
    assert.equal(hash(await fs.readFile(catalogPath)), hash(initial), 'Fixture catalog restoration');
    assert.equal((await fs.stat(catalogPath)).mode & 0o777, mode);
    await fs.rm(directory, { recursive: true, force: true });
    const restored = await get('/api/games');
    assert.equal(digestIds(restored.value.games), originalIdentity, 'Restored public fixture identity');
  }
  report.complete = true;
  report.restored = true;
  await persist();
  console.log('PASS RP01 load matrix: 3 sizes, 2 repeats, 2 concurrency levels, exact catalog restoration');
}
main().catch(error => { console.error('RP01 load failed:', error.message); process.exitCode = 1; });
