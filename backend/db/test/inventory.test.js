import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {inventoryLegacy} from '../legacy-inventory.js';
import {makeSnapshot,record} from './legacy-fixture.js';
async function fixture(t) {
  const root=await fs.mkdtemp(path.join(tmpdir(),'retro-inventory-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  await makeSnapshot(root);
  return root;
}
test('inventory is deterministic, read-only, verifies large/nested and missing/shared assets',async t=>{
  const root=await fixture(t);
  const a=await inventoryLegacy(root,'runtime'),b=await inventoryLegacy(root,'runtime');
  assert.deepEqual(a,b);
  assert.equal(a.manifest.records,4);assert.equal(a.manifest.launches,4);assert.equal(a.manifest.unmatched,1);
  assert.equal(a.manifest.unreferencedAssets,1);
  assert.equal(a.records[0].rom.sha256,a.records[3].rom.sha256);
  assert.equal(a.records[0].rom.bytes,2097152);assert.equal(a.records[0].rom.mode,0o640);
  assert.equal(a.records[0].rom.uid,process.getuid());
  assert.equal(a.records[2].rom.missing,true);
  assert.equal(a.records[2].biosFiles[0].missing,true);
  assert.equal(a.records[0].art[0].path,'covers/library/a b.png');
  assert.ok(!JSON.stringify(a).includes('PRIVATE_'));
  assert.ok(!JSON.stringify(a).includes('admin-token'));
});
test('refuses ambiguous identities, flags, malformed JSON and paths',async t=>{
  const root=await fixture(t),file=path.join(root,'catalog/runtime-games.json');
  for(const [games,code] of [
    [[record(),record({rom:'nested/two.gen'})],/DUPLICATE_IDENTITY/],
    [[record(),record({id:'different'})],/DUPLICATE_IDENTITY/],
    [[record({public:'false'})],/AMBIGUOUS_FLAG/],
    [[record({rom:'../outside'})],/UNSAFE_ROM/],
    [[record({bios:['test.bin','test.bin']})],/INVALID_BIOS/],
    [[record({cover:'/covers/%2e%2e/secret.png'})],/UNSAFE_ARTWORK/]
  ]) {
    await fs.writeFile(file,JSON.stringify({games}));await assert.rejects(inventoryLegacy(root,'runtime'),code);
  }
  await fs.writeFile(file,'{bad');await assert.rejects(inventoryLegacy(root,'runtime'),/INVALID_JSON/);
});
test('refuses nested symlink, and detects byte/mode changes',async t=>{
  const root=await fixture(t);
  const before=await inventoryLegacy(root,'runtime');
  await fs.chmod(path.join(root,'games/roms/nested/one.gen'),0o600);
  assert.notEqual((await inventoryLegacy(root,'runtime')).sourceDigest,before.sourceDigest);
  await fs.symlink(path.join(root,'games/roms/nested'),path.join(root,'games/roms/link'));
  await assert.rejects(inventoryLegacy(root,'runtime'),/SYMLINK_PATH/);
});
test('explicit template and preset inventories never read runtime counters',async t=>{
  const root=await fixture(t);
  await fs.copyFile(path.join(root,'catalog/runtime-games.json'),path.join(root,'catalog/games.json'));
  await fs.mkdir(path.join(root,'catalog/presets'));
  await fs.copyFile(path.join(root,'catalog/runtime-games.json'),path.join(root,'catalog/presets/curated-classics.json'));
  for(const kind of ['template','preset']) {
    const a=await inventoryLegacy(root,kind);assert.equal(a.manifest.launches,0);
    assert.equal(a.manifest.files.some(f=>f.path==='catalog/stats.json'),false);
  }
});
