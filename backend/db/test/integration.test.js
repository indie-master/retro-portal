import assert from 'node:assert/strict';
import test from 'node:test';
import { cp, mkdtemp, rm, appendFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPool, transaction } from '../connection.js';
import { migrate } from '../migrate.js';

const pool = createPool();
test.after(() => pool.end());
const game = '10000000-0000-4000-8000-000000000001';
const variant = '20000000-0000-4000-8000-000000000001';
const rom = '30000000-0000-4000-8000-000000000001';
const bios = '40000000-0000-4000-8000-000000000001';
const migrations = fileURLToPath(new URL('../migrations/', import.meta.url));

test('fresh concurrent migrations serialize, repeat is a no-op', async () => {
  const [a,b] = await Promise.all([migrate(pool), migrate(pool)]);
  assert.deepEqual([a.applied.length,b.applied.length].sort(), [0,4]);
  assert.deepEqual(await migrate(pool), { applied: [], total: 4 });
  const result = await pool.query('SELECT version FROM public.retro_schema_migrations ORDER BY version');
  assert.deepEqual(result.rows.map(row => row.version), [1,2,3,4]);
});

test('checksum drift and partially applied migration fail closed', async t => {
  const dir = await mkdtemp(join(tmpdir(),'retro-migrations-'));
  t.after(() => rm(dir,{recursive:true,force:true}));
  await cp(migrations, dir, {recursive:true});
  await appendFile(join(dir,'0001_catalog.sql'),'\n-- changed\n');
  await assert.rejects(migrate(pool,dir), /ledger mismatch/);
  await cp(join(migrations,'0001_catalog.sql'), join(dir,'0001_catalog.sql'));
  await writeFile(join(dir,'0005_failure.sql'), 'CREATE TABLE retro.must_rollback(id integer);\nSELECT missing_function();\n');
  await assert.rejects(migrate(pool,dir), {code:'42883'});
  assert.equal((await pool.query("SELECT to_regclass('retro.must_rollback') AS relation")).rows[0].relation,null);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM public.retro_schema_migrations')).rows[0].n,4);
});

test('relational fixtures retain distinct variant identity, legacy save key, metadata and assets', async () => {
  await transaction(pool, async c => {
    await c.query("INSERT INTO retro.platforms VALUES ('ps1','PlayStation')");
    await c.query("INSERT INTO retro.games(id,platform_id,title,metadata) VALUES ($1,'ps1','Fixture',$2)",[game,{source:'fixture',custom:{value:7}}]);
    await c.query("INSERT INTO retro.rom_assets(id,path,byte_size,sha256) VALUES ($1,'ps1/nested/fixture.chd',12,$2)",[rom,'a'.repeat(64)]);
    await c.query("INSERT INTO retro.bios_assets(id,path) VALUES ($1,'ps1/fixture.bin')",[bios]);
    await c.query("INSERT INTO retro.game_variants(id,game_id,rom_asset_id,legacy_id,legacy_save_key,engine,core,is_primary,legacy_record) VALUES ($1,$2,$3,'fixture',123,'emulatorjs','psx',true,$4)",[variant,game,rom,{privateFlag:false,custom:['keep']}]);
    await c.query("INSERT INTO retro.game_variants(game_id,rom_asset_id,legacy_id,legacy_save_key,engine,public,enabled) VALUES ($1,$2,'fixture-alt',124,'emulatorjs',false,false)",[game,rom]);
    await c.query('INSERT INTO retro.variant_bios VALUES ($1,$2,0)',[variant,bios]);
    await c.query("INSERT INTO retro.artwork(variant_id,kind,path,provenance) VALUES ($1,'cover','library/fixture.png',$2)",[variant,{license:'fixture'}]);
    await c.query("INSERT INTO retro.daily_launch_counts VALUES ($1,'2026-01-01',2)",[variant]);
  });
  const result = await pool.query('SELECT legacy_id, legacy_save_key, public, enabled FROM retro.game_variants ORDER BY legacy_id');
  assert.deepEqual(result.rows,[{legacy_id:'fixture',legacy_save_key:'123',public:true,enabled:true},{legacy_id:'fixture-alt',legacy_save_key:'124',public:false,enabled:false}]);
});

test('constraints reject traversal, duplicate legacy keys, second primary and dangling references', async () => {
  for (const path of ['/absolute','foo/../bar','foo//bar','foo\\bar','foo/./bar']) {
    await assert.rejects(pool.query('INSERT INTO retro.rom_assets(path) VALUES ($1)',[path]),{code:'23514'});
  }
  await assert.rejects(pool.query("INSERT INTO retro.game_variants(game_id,legacy_id,legacy_save_key,engine) VALUES ($1,'duplicate',123,'emulatorjs')",[game]),{code:'23505'});
  await assert.rejects(pool.query("INSERT INTO retro.game_variants(game_id,engine,is_primary) VALUES ($1,'emulatorjs',true)",[game]),{code:'23505'});
  await assert.rejects(pool.query("INSERT INTO retro.games(platform_id,title) VALUES ('unknown','bad')"),{code:'23503'});
  await assert.rejects(pool.query('DELETE FROM retro.rom_assets WHERE id=$1',[rom]),{code:'23503'});
  await assert.rejects(pool.query("INSERT INTO retro.daily_launch_counts VALUES ($1,'2026-01-02',-1)",[variant]),{code:'23514'});
});

test('real transaction rollback and concurrent optimistic updates', async () => {
  await assert.rejects(transaction(pool,async c => {
    await c.query("UPDATE retro.games SET title='not committed' WHERE id=$1",[game]);
    throw new Error('fixture rollback');
  }),/fixture rollback/);
  assert.equal((await pool.query('SELECT title FROM retro.games WHERE id=$1',[game])).rows[0].title,'Fixture');
  const update = title => transaction(pool, c => c.query('UPDATE retro.games SET title=$2, revision=revision+1 WHERE id=$1 AND revision=0',[game,title]));
  const results = await Promise.all([update('updated a'),update('updated b')]);
  assert.deepEqual(results.map(r=>r.rowCount).sort(),[0,1]);
  assert.equal((await pool.query('SELECT revision FROM retro.games WHERE id=$1',[game])).rows[0].revision,'1');
});
