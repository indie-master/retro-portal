import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import WebSocket from 'ws';
import { createPool } from '../connection.js';
import { migrate } from '../migrate.js';
import { importLegacy } from '../legacy-import.js';
import { makeSnapshot } from './legacy-fixture.js';

test('real PostgreSQL HTTP, WS, publication, uploads, metadata and restart',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'rp02-http-pg-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
  await makeSnapshot(root);
  const db='rp02_import_http',pool=createPool({...process.env,RP_DB_NAME:db});t.after(()=>pool.end());
  await migrate(pool);await importLegacy(pool,root,'runtime');
  const catalogFile=path.join(root,'catalog/runtime-games.json'),original=await fs.readFile(catalogFile);
  const listener=net.createServer();listener.listen(0,'127.0.0.1');await once(listener,'listening');
  const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));
  const token='rp02-fixture-admin-token',origin='http://127.0.0.1:'+port;
  let child;
  async function start() {
    child=spawn(process.execPath,['server.js'],{cwd:path.resolve(import.meta.dirname,'../..'),stdio:['ignore','pipe','inherit'],
      env:{...process.env,RP_DB_NAME:db,RP02_CATALOG_BACKEND:'postgres',PORT:String(port),CATALOG_FILE:catalogFile,
        ROM_ROOT:path.join(root,'games/roms'),BIOS_ROOT:path.join(root,'games/bios'),PUBLIC_ROOT:path.join(root,'public'),
        COVER_ROOT:path.join(root,'public/covers/library'),SCREENSHOT_ROOT:path.join(root,'public/screenshots/library'),
        ADMIN_TOKEN:token,WIKIPEDIA_METADATA:'0',THEGAMESDB_API_KEY:'',EMULATORJS_WEB_ORIGIN:'http://127.0.0.1:1'}});
    let timer;
    try { await Promise.race([new Promise((resolve,reject)=>{
      child.stdout.on('data',data=>{if(String(data).includes('listening'))resolve();});
      child.once('exit',code=>reject(new Error('backend exited '+code)));child.once('error',reject);
    }),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('startup timeout')),15000);})]); }
    finally {clearTimeout(timer);}
  }
  async function stop(){if(child?.exitCode===null){child.kill();await once(child,'exit');}}
  t.after(stop);await start();
  async function req(url,method='GET',body,headers={}) {
    const response=await fetch(origin+url,{method,headers:{Authorization:'Bearer '+token,...headers},body,signal:AbortSignal.timeout(15000)});
    return {status:response.status,body:response.status===204?null:await response.json()};
  }
  assert.equal((await req('/healthz')).status,204);
  assert.equal((await req('/readyz')).status,503); // actual runtime is absent in this isolated SQL test
  assert.deepEqual((await req('/api/games')).body,{games:[]});
  assert.equal((await req('/api/v1/catalog/games?limit=101')).status,400);
  assert.equal((await req('/api/v1/catalog/games?limit=1')).status,200);
  assert.equal((await req('/api/admin/games','GET',undefined,{Authorization:'Bearer invalid'})).status,401);
  const admin=await req('/api/admin/games');
  assert.deepEqual(admin.body.games.map(g=>g.id),['fixture-one','experimental','shared-rom']);
  const patch=await req('/api/admin/games/fixture-one','PATCH',JSON.stringify({title:'HTTP edit',public:false}),{'Content-Type':'application/json'});
  assert.equal(patch.status,200);assert.equal(patch.body.game.title,'HTTP edit');assert.equal(patch.body.game.public,false);
  const approved=await req('/api/admin/metadata/approve/fixture-one','POST');
  assert.equal(approved.status,200);assert.equal(approved.body.game.title,'proposal');
  const upload=await req('/api/admin/upload/rom','POST',Buffer.from('synthetic fixture ROM'),{'X-System':'megadrive','X-File-Name':'rp02-test.gen'});
  assert.equal(upload.status,201);assert.equal(upload.body.game.installed,true);
  const id=upload.body.game.id,rom=upload.body.game.rom;
  const img=Buffer.from([137,80,78,71,13,10,26,10,1]);
  const cover=await req('/api/admin/upload/cover/'+id,'POST',img,{'X-File-Name':'fixture.png'});
  assert.equal(cover.status,201);assert.equal(cover.body.changed,true);
  const automated=await req('/api/admin/upload/cover/'+id,'POST',img,{'X-File-Name':'fixture.png','X-Retro-Automated-Metadata':'1','X-Retro-If-Missing':'1'});
  assert.equal(automated.status,201);assert.equal(automated.body.changed,false);
  const screenshot=await req('/api/admin/upload/screenshot/'+id+'/snap','POST',img,{'X-File-Name':'fixture.png'});
  assert.equal(screenshot.status,201);assert.equal(screenshot.body.changed,true);
  const bios=await req('/api/admin/upload/bios','POST',Buffer.from('synthetic BIOS fixture'),{'X-System':'ps1','X-File-Name':'fixture.bin','X-Bios-Name':'fixture.bin'});
  assert.equal(bios.status,201);
  assert.equal((await pool.query("SELECT byte_size FROM retro.bios_assets WHERE path='ps1/fixture.bin'")).rows[0].byte_size,String(Buffer.byteLength('synthetic BIOS fixture')));
  const ws=new WebSocket('ws://127.0.0.1:'+port+'/ws/presence',{origin});
  t.after(()=>ws.terminate());await once(ws,'open');
  ws.send(JSON.stringify({type:'hello',sessionId:'fixture'}));ws.send(JSON.stringify({type:'playing',gameId:id}));
  for(let n=0;n<20;n++){if((await req('/api/status')).body.byGame[id]===1)break;await new Promise(r=>setTimeout(r,50));}
  assert.equal((await req('/api/status')).body.byGame[id],1);
  assert.equal((await req('/api/activity')).body.real,true);
  ws.close();await once(ws,'close');
  await stop();await start();
  assert.ok((await req('/api/admin/games')).body.games.some(g=>g.id===id&&g.installed));
  const removed=await req('/api/admin/library/'+id+'?purge=1','DELETE');
  assert.equal(removed.status,200);assert.ok(removed.body.removed.includes('rom:'+rom));
  await assert.rejects(fs.stat(path.join(root,'games/roms',rom)),{code:'ENOENT'});
  assert.deepEqual(await fs.readFile(catalogFile),original);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM retro.file_operations')).rows[0].n,0);
});
