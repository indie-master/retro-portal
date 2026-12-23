import test from 'node:test';
import assert from 'node:assert/strict';
import { createCatalogReader, readActivity, rankLaunches } from '../backend/catalog-reader.js';

function fixture(records) {
  const hydrated = [];
  let reads = 0, placeholders = 0;
  const reader = createCatalogReader({
    async readCatalog() { reads++; return records; },
    async hydrate(record) {
      hydrated.push(record.id);
      return { ...record, publicVisible: record.public !== false && record.playable !== false,
        screenshotStatus: { snap: true }, pendingMetadata: { title: 'private proposal' } };
    },
    async placeholderCover() { placeholders++; return '/covers/placeholder.svg'; }
  });
  return { ...reader, hydrated, reads: () => reads, placeholders: () => placeholders };
}
const record = (id, overrides = {}) => ({ id, title: id, system: 'Mega Drive', cover: '', ...overrides });
test('detail hydrates only requested enabled records; visibility and projection stay unchanged', async () => {
  const f = fixture([record('other'), record('wanted', { playable: false }), record('wanted'),
    record('hidden', { public: false }), record('disabled', { enabled: false })]);
  const game = await f.getPublicGame('wanted');
  assert.equal(game.id, 'wanted');
  assert.equal(game.cover, '/covers/placeholder.svg');
  assert.equal(Object.hasOwn(game, 'pendingMetadata'), false);
  assert.equal(Object.hasOwn(game, 'screenshotStatus'), false);
  assert.deepEqual(f.hydrated, ['wanted', 'wanted']);
  assert.equal(await f.getPublicGame('hidden'), undefined);
  assert.equal(await f.getPublicGame('disabled'), undefined);
  assert.equal(await f.getPublicGame('absent'), undefined);
  assert.equal(f.hydrated.length, 2);
  assert.equal((await f.getGame('hidden')).pendingMetadata.title, 'private proposal');
  assert.deepEqual(f.hydrated, ['wanted', 'wanted', 'hidden']);
});
test('activity hydrates top-ranked union once, keeps rank-before-visibility and never backfills', async () => {
  const records = Array.from({ length: 500 }, (_, i) => record('game-' + i));
  records[1].public = false; records[3].playable = false;
  const f = fixture(records);
  const activity = await readActivity({
    presence: { online: 9, playing: 9, byGame: { 'game-1': 5, 'game-0': 3, 'game-2': 1 } },
    launches: [{ gameId: 'game-3', ts: 1 }, { gameId: 'game-3', ts: 1 },
      { gameId: 'game-0', ts: 1 }, { gameId: 'game-4', ts: 1 }],
    cutoff: 1, limit: 2, getPublicGames: f.getPublicGames
  });
  assert.deepEqual(f.hydrated, ['game-0', 'game-3']);
  assert.equal(f.reads(), 1);
  assert.equal(f.placeholders(), 1);
  assert.deepEqual(activity.current.map(x => [x.id, x.players]), [['game-0', 3]]);
  assert.deepEqual(activity.popular7d.map(x => [x.id, x.launches]), [['game-0', 1]]);
  assert.equal(activity.real, true);
});
test('empty activity validates the catalog without hydrating any games', async () => {
  const f = fixture([record('other')]);
  assert.deepEqual(await readActivity({ presence: { online: 0, playing: 0, byGame: {} },
    launches: [], cutoff: 0, getPublicGames: f.getPublicGames }),
  { online: 0, playing: 0, byGame: {}, current: [], popular7d: [], real: true });
  assert.equal(f.reads(), 1);
  assert.equal(f.hydrated.length, 0);
});
test('launch ranking preserves cutoff and handles inherited-property IDs safely', () => {
  assert.deepEqual(rankLaunches([
    { gameId: 'constructor', ts: 2 }, { gameId: '__proto__', ts: 2 },
    { gameId: '2', ts: 2 }, { gameId: '2', ts: 1 }, { gameId: 'old', ts: 0 }
  ], 1, 6), [['2', 2], ['constructor', 1], ['__proto__', 1]]);
});
test('complete public and admin catalogs preserve legacy ordering and filtering', async () => {
  const f = fixture([record('b'), record('private', { public: false }), record('a'), record('disabled', { enabled: false })]);
  assert.deepEqual((await f.getPublicGames()).map(g => g.id), ['b', 'a']);
  assert.deepEqual((await f.getGames()).map(g => g.id), ['b', 'private', 'a']);
});

test('missing or corrupt catalog is still surfaced on an empty activity request', async () => {
  const reader = createCatalogReader({
    readCatalog: async () => { throw new Error('invalid catalog'); },
    hydrate: () => { throw new Error('unexpected hydration'); },
    placeholderCover: () => ''
  });
  await assert.rejects(readActivity({
    presence: { online: 0, playing: 0, byGame: {} },
    launches: [], cutoff: 0, getPublicGames: reader.getPublicGames
  }), /invalid catalog/);
});
