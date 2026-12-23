import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createPool} from '../connection.js';
import {migrate} from '../migrate.js';
import {inventoryLegacy} from '../legacy-inventory.js';
import {importLegacy} from '../legacy-import.js';
import {makeSnapshot} from './legacy-fixture.js';

const poolFor=name=>createPool({...process.env,RP_DB_NAME:'rp02_import_'+name});
const tables=['platforms','games','rom_assets','bios_assets','game_variants','variant_bios','artwork','daily_launch_counts','unmatched_launch_counts','legacy_import'];
async function counts(pool) {
  const result={};
  for(const table of tables) result[table]=(await pool.query(`SELECT count(*)::int AS n FROM retro.${table}`)).rows[0].n;
  return result;
}
test('real PostgreSQL import: rollback, process interruption, concurrent retry, source/target drift',async t=>{
  const root=await fs.mkdtemp(path.join(tmpdir(),'retro-import-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const catalog=await makeSnapshot(root);
  const pool=poolFor('runtime');t.after(()=>pool.end());await migrate(pool);
  const empty=await counts(pool),before=await inventoryLegacy(root,'runtime');
  await assert.rejects(importLegacy(pool,root,'runtime',{afterWrite:n=>{if(n===4)throw Error('injected failure');}}),/injected failure/);
  assert.deepEqual(await counts(pool),empty);
  const child=spawn(process.execPath,['--input-type=module','-e',
    "import {createPool} from './db/connection.js'; import {importLegacy} from './db/legacy-import.js'; await importLegacy(createPool(),process.argv[1],'runtime',{afterWrite:n=>{if(n===4)process.exit(79)}});",root],
    {cwd:path.resolve(import.meta.dirname,'../..'),env:{...process.env,RP_DB_NAME:'rp02_import_runtime'},stdio:'inherit'});
  assert.equal((await once(child,'exit'))[0],79);
  // The subsequent row locks wait for the aborted connection's transaction.
  const [a,b]=await Promise.all([importLegacy(pool,root,'runtime'),importLegacy(pool,root,'runtime')]);
  assert.deepEqual([a.status,b.status].sort(),['imported','unchanged']);
  assert.equal(a.targetDigest,b.targetDigest);
  const actual=await counts(pool);
  assert.deepEqual(actual,{platforms:1,games:4,rom_assets:3,bios_assets:2,game_variants:4,variant_bios:2,artwork:3,daily_launch_counts:2,unmatched_launch_counts:1,legacy_import:1});
  const {rows}=await pool.query('SELECT legacy_id,legacy_save_key,legacy_record,public,enabled,experimental,demo,game_id,rom_asset_id FROM retro.game_variants ORDER BY legacy_id');
  assert.deepEqual(rows.map(r=>r.legacy_record),[...catalog.games].sort((a,b)=>a.id.localeCompare(b.id)));
  assert.equal(new Set(rows.map(r=>r.game_id)).size,4);
  assert.equal(rows.find(r=>r.legacy_id==='fixture-one').rom_asset_id,rows.find(r=>r.legacy_id==='shared-rom').rom_asset_id);
  assert.equal(rows.find(r=>r.legacy_id==='fixture-one').public,false);
  assert.equal(rows.find(r=>r.legacy_id==='fixture-two').enabled,false);
  assert.equal(rows.find(r=>r.legacy_id==='experimental').experimental,true);
  assert.equal(rows.find(r=>r.legacy_id==='shared-rom').demo,true);
  assert.equal((await pool.query('SELECT sum(launches)::int AS n FROM retro.daily_launch_counts')).rows[0].n,3);
  assert.equal((await pool.query('SELECT sum(launches)::int AS n FROM retro.unmatched_launch_counts')).rows[0].n,1);
  const manifest=(await pool.query('SELECT manifest,catalog_metadata,image_sources FROM retro.legacy_import')).rows[0];
  assert.deepEqual(manifest.manifest,before.manifest);assert.deepEqual(manifest.catalog_metadata,catalog.custom?{custom:catalog.custom}:{});
  assert.equal(manifest.image_sources.approved['fixture-one'].license,'fixture');
  assert.ok(!JSON.stringify(manifest).includes('PRIVATE_'));
  assert.deepEqual(await inventoryLegacy(root,'runtime'),before);
  await fs.writeFile(path.join(root,'games/roms/nested/two.gen'),'changed bytes');
  await assert.rejects(importLegacy(pool,root,'runtime'),/SOURCE_SNAPSHOT_MISMATCH/);
  await fs.writeFile(path.join(root,'games/roms/nested/two.gen'),'second image');
  await pool.query("UPDATE retro.games SET title='drift'");
  await assert.rejects(importLegacy(pool,root,'runtime'),/TARGET_DRIFT/);
  assert.deepEqual(await counts(pool),actual);
});
for(const [kind,expected] of [['template',22],['preset',16]]) test('actual bundled '+kind+' imports independently',async t=>{
  const pool=poolFor(kind);t.after(()=>pool.end());await migrate(pool);
  const source=await inventoryLegacy('/bundled',kind);
  const a=await importLegacy(pool,'/bundled',kind),b=await importLegacy(pool,'/bundled',kind);
  assert.equal(a.status,'imported');assert.equal(b.status,'unchanged');
  assert.equal(a.manifest.records,expected);assert.equal(a.manifest.launches,0);
  assert.equal((await counts(pool)).games,expected);
  const {rows}=await pool.query('SELECT legacy_id,legacy_save_key FROM retro.game_variants ORDER BY legacy_id');
  assert.deepEqual(rows,source.records.map(r=>({legacy_id:r.raw.id,legacy_save_key:String(r.raw.gameId)})).sort((a,b)=>a.legacy_id.localeCompare(b.legacy_id)));
  assert.deepEqual(await inventoryLegacy('/bundled',kind),source);
});
test('unmarked nonempty target refuses overwrite',async t=>{
  const pool=poolFor('nonempty');t.after(()=>pool.end());await migrate(pool);
  await pool.query("INSERT INTO retro.platforms VALUES ('ps1','existing')");
  await assert.rejects(importLegacy(pool,'/bundled','template'),/TARGET_NOT_EMPTY/);
  assert.equal((await pool.query('SELECT name FROM retro.platforms')).rows[0].name,'existing');
});
