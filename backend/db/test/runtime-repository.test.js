import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createPool } from '../connection.js';
import { migrate } from '../migrate.js';
import { importLegacy } from '../legacy-import.js';
import { createPostgresCatalogRepository } from '../catalog-repository.js';
import { createLibraryDelete } from '../../library-delete.js';
import { makeSnapshot, record } from './legacy-fixture.js';

const rootMap=root=>({rom:path.join(root,'games/roms'),bios:path.join(root,'games/bios'),
  cover:path.join(root,'public/covers/library'),screenshot:path.join(root,'public/screenshots/library')});
const poolFor=name=>createPool({...process.env,RP_DB_NAME:'rp02_import_'+name});
test('real PostgreSQL serialized edits, identity, shared files, rollback and restart replay',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'rp02-write-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const original=await makeSnapshot(root);
  const source=await fs.readFile(path.join(root,'catalog/runtime-games.json'));
  const pool=poolFor('write');t.after(()=>pool.end());await migrate(pool);await importLegacy(pool,root,'runtime');
  const roots=rootMap(root);
  const repo=createPostgresCatalogRepository(pool,roots);
  await repo.initialize();
  assert.deepEqual(await repo.read(),original);
  await assert.rejects(importLegacy(pool,root,'runtime'),/RUNTIME_ALREADY_ACTIVATED/);
  const edit=(key,value)=>repo.mutate(async data=>{await new Promise(resolve=>setTimeout(resolve,20));data.games.find(g=>g.id==='fixture-one')[key]=value;});
  await Promise.all([edit('title','Changed title'),edit('description','Changed description')]);
  const updated=(await repo.readRecords(['fixture-one']))[0];
  assert.equal(updated.title,'Changed title');assert.equal(updated.description,'Changed description');assert.equal(updated.gameId,1001);
  const row=(await pool.query(`SELECT g.title,g.revision,g.metadata,v.legacy_save_key FROM retro.games g JOIN retro.game_variants v ON v.game_id=g.id WHERE v.legacy_id='fixture-one'`)).rows[0];
  assert.equal(row.title,'Changed title');assert.equal(row.metadata.description,'Changed description');assert.equal(row.revision,'2');assert.equal(row.legacy_save_key,'1001');
  await assert.rejects(edit('gameId',9999),/save-identity-change/);

  const staged=await repo.files.allocate('rom','nested/new.gen');await fs.writeFile(staged.file,'new payload');
  await assert.rejects(repo.mutate(async(data,files)=>{
    await files.publish('rom',staged.source,'nested/new.gen');
    data.games.push(record({id:'new-game',gameId:1100,rom:'nested/new.gen'}));
    throw new Error('injected-before-commit');
  }),/injected-before-commit/);
  assert.equal((await repo.readRecords(['new-game'])).length,0);
  await assert.rejects(fs.stat(path.join(roots.rom,'nested/new.gen')),{code:'ENOENT'});
  await repo.initialize({cleanup:true});
  await assert.rejects(fs.stat(staged.file),{code:'ENOENT'});

  // A separate process exits immediately after PostgreSQL COMMIT, before the
  // public file is changed or any in-memory callbacks can run.
  const child=spawn(process.execPath,['--input-type=module','-e',`
    import fs from 'node:fs/promises';
    import {createPool} from './db/connection.js';
    import {createPostgresCatalogRepository} from './db/catalog-repository.js';
    const roots=JSON.parse(process.argv[1]);
    const r=createPostgresCatalogRepository(createPool(),roots,{afterCommit:()=>process.exit(79)});
    const s=await r.files.allocate('rom','nested/recovered.gen');await fs.writeFile(s.file,'recover bytes');
    await r.mutate(async(data,files)=>{
      await files.publish('rom',s.source,'nested/recovered.gen');
      data.games.push({id:'recovered',gameId:1200,title:'Recovered',system:'Mega Drive',core:'segaMD',rom:'nested/recovered.gen'});
    });`,JSON.stringify(roots)],{cwd:path.resolve(import.meta.dirname,'../..'),env:{...process.env,RP_DB_NAME:'rp02_import_write'},stdio:'inherit'});
  assert.equal((await once(child,'exit'))[0],79);
  await assert.rejects(repo.readRecords(),/catalog-unavailable/);
  await assert.rejects(fs.stat(path.join(roots.rom,'nested/recovered.gen')),{code:'ENOENT'});
  const pending=(await pool.query('SELECT operations FROM retro.file_operations')).rows[0].operations[0];
  // Foreign replacement must not be overwritten during recovery.
  await fs.writeFile(path.join(roots.rom,'nested/recovered.gen'),'foreign');
  await assert.rejects(repo.initialize(),/file-operation-conflict/);
  assert.equal(await fs.readFile(path.join(roots.rom,'nested/recovered.gen'),'utf8'),'foreign');
  await fs.unlink(path.join(roots.rom,'nested/recovered.gen'));
  // Simulate interruption after atomic publication but before intent deletion.
  await repo.files.complete(pending);
  await repo.initialize();await repo.initialize();
  assert.equal(await fs.readFile(path.join(roots.rom,'nested/recovered.gen'),'utf8'),'recover bytes');
  assert.equal((await repo.readRecords(['recovered']))[0].gameId,1200);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM retro.file_operations')).rows[0].n,0);

  const remove=createLibraryDelete({repository:repo,romRoot:roots.rom,coverRoot:roots.cover});
  await repo.recordLaunch('fixture-one');
  const result=await remove('fixture-one',true);
  assert.deepEqual(result.removed,['cover:a b.png']);
  assert.equal((await fs.stat(path.join(roots.rom,'nested/one.gen'))).size,2*1024*1024);
  assert.equal((await repo.readRecords(['fixture-one'])).length,0);
  assert.ok((await pool.query("SELECT sum(launches)::int AS n FROM retro.unmatched_launch_counts WHERE legacy_id='fixture-one'")).rows[0].n>=3);
  const interrupted=createPostgresCatalogRepository(pool,roots,{afterCommit:()=>{throw new Error('interrupted-delete');}});
  await assert.rejects(createLibraryDelete({repository:interrupted,romRoot:roots.rom,coverRoot:roots.cover})('recovered',true),/interrupted-delete/);
  assert.equal(await fs.readFile(path.join(roots.rom,'nested/recovered.gen'),'utf8'),'recover bytes');
  await repo.initialize();
  await assert.rejects(fs.stat(path.join(roots.rom,'nested/recovered.gen')),{code:'ENOENT'});
  assert.deepEqual(await fs.readFile(path.join(root,'catalog/runtime-games.json')),source);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM retro.file_operations')).rows[0].n,0);
});
