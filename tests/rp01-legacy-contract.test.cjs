'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { inspectLegacy } = require('./helpers/rp01-legacy-contract.cjs');

const record = (overrides = {}) => ({ id: 'fixture-one', gameId: 1001,
  title: 'Same title', system: 'Mega Drive', core: 'segaMD', rom: 'nested/one.gen', ...overrides });
const encode = games => Buffer.from(JSON.stringify({ games, unknownTopLevel: { retained: true } }));
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'rp01-contract-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const roots = { rom: path.join(directory, 'rom'), bios: path.join(directory, 'bios') };
  await fs.mkdir(path.join(roots.rom, 'nested'), { recursive: true });
  await fs.mkdir(roots.bios);
  for (const name of ['one.gen', 'two.gen']) await fs.writeFile(path.join(roots.rom, 'nested', name), Buffer.from('synthetic fixture'));
  await fs.writeFile(path.join(roots.bios, 'test.bin'), Buffer.from('synthetic BIOS fixture, not firmware'));
  return { directory, roots };
}
const codes = (report, severity) => report[severity].map(x => x.code);
test('real bundled templates keep unique IDs; missing assets are warnings', async t => {
  const { roots } = await fixture(t);
  for (const file of ['catalog/games.json', 'catalog/presets/curated-classics.json']) {
    const bytes = await fs.readFile(path.resolve(__dirname, '..', file));
    const report = await inspectLegacy(bytes, roots);
    assert.equal(report.ok, true, JSON.stringify(report.blockers));
    assert.equal(report.count, JSON.parse(bytes).games.length);
    assert.equal(report.sourceSha256, digest(bytes));
    assert.ok(codes(report, 'warnings').includes('MISSING_ASSET'));
  }
});
test('same title variants, hidden and disabled entries, unknown metadata and source bytes', async t => {
  const { directory, roots } = await fixture(t);
  const records = [record({ public: false, unknown: { x: [1, 2] }, pendingMetadata: { title: 'proposal' },
    managedScreenshots: { snap: '/screenshots/library/example.png' }, manualMetadataFields: ['title'] }),
    record({ id: 'fixture-two', gameId: 1002, rom: 'nested/two.gen', enabled: false, bios: 'test.bin' }),
    record({ id: 'experimental', gameId: 1003, rom: 'missing.chd', engine: 'flycast-wasm' })];
  const bytes = encode(records);
  const file = path.join(directory, 'runtime-games.json');
  await fs.writeFile(file, bytes, { mode: 0o600 });
  const before = await fs.stat(file);
  const report = await inspectLegacy(await fs.readFile(file), roots);
  assert.equal(report.ok, true);
  assert.equal(report.count, 3);
  assert.deepEqual(report.identity.map(x => [x.public, x.enabled, x.experimental]), [[false, true, false], [true, false, false], [true, true, true]]);
  assert.equal(report.identity[0].recordSha256, digest(JSON.stringify(records[0])));
  assert.deepEqual(await fs.readFile(file), bytes);
  const after = await fs.stat(file);
  assert.equal(after.mtimeMs, before.mtimeMs);
  assert.equal(after.mode, before.mode);
  assert.deepEqual(await inspectLegacy(bytes, roots), report, 'repeatable validation');
});
test('duplicate IDs and numeric save IDs block; shared path is explicitly reported', async t => {
  const { roots } = await fixture(t);
  const report = await inspectLegacy(encode([record(), record()]), roots);
  assert.equal(report.ok, false);
  for (const code of ['DUPLICATE_ID', 'DUPLICATE_GAME_ID']) assert.ok(codes(report, 'blockers').includes(code));
  assert.ok(codes(report, 'warnings').includes('SHARED_ROM_REFERENCE'));
});
test('malformed JSON and shape fail closed; no implicit coercion', async t => {
  const { roots } = await fixture(t);
  for (const bytes of [Buffer.from('{'), Buffer.from('{"games":{}}'), encode([null]),
    encode([record({ gameId: '1001', public: 'false', controls: [] })])]) {
    assert.equal((await inspectLegacy(bytes, roots)).ok, false);
  }
});
test('unsafe paths and nested symlink references block; missing files remain visible warnings', async t => {
  const { directory, roots } = await fixture(t);
  await fs.writeFile(path.join(directory, 'outside.gen'), 'outside');
  await fs.symlink(directory, path.join(roots.rom, 'linked'));
  await fs.symlink(path.join(directory, 'outside.gen'), path.join(roots.rom, 'link.gen'));
  const inputs = ['../outside.gen', '/outside.gen', 'nested\\one.gen', 'C:/outside.gen',
    'linked/outside.gen', 'link.gen', 'nested/missing.gen'];
  const report = await inspectLegacy(encode(inputs.map((rom, i) => record({ id: 'path-' + i, gameId: i + 1, rom }))), roots);
  assert.equal(report.ok, false);
  assert.equal(codes(report, 'blockers').filter(c => c === 'UNSAFE_PATH').length, 4);
  assert.equal(codes(report, 'blockers').filter(c => c === 'SYMLINK_ASSET').length, 2);
  assert.equal(codes(report, 'warnings').filter(c => c === 'MISSING_ASSET').length, 1);
  assert.equal(await fs.readFile(path.join(directory, 'outside.gen'), 'utf8'), 'outside');
});
