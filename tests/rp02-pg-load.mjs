import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec=promisify(execFile);
const origin='http://retro.localhost:18091';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const quantile=(values,p)=>values.slice().sort((a,b)=>a-b)[Math.ceil(values.length*p)-1];
const round=x=>Math.round(x*100)/100;
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.equal(process.env.RP02_DISPOSABLE_RUNTIME,'1');
assert.ok((await fs.realpath(process.cwd())).startsWith(path.resolve(process.env.RUNNER_TEMP)+path.sep));
const [mode,sizeArg,snapshot]=process.argv.slice(2);
const size=Number(sizeArg);
assert.ok([30,100,500].includes(size));
const seed=JSON.parse(await fs.readFile('catalog/runtime-games.json','utf8')).games.find(g=>g.id==='tank-battle'&&g.demo===true);
assert.ok(seed);
const directory='rp02-load';
const ids=Array.from({length:size},(_,i)=>'rp01-load-'+String(i+1).padStart(4,'0'));
if(mode==='seed') {
  assert.ok(snapshot&&path.resolve(snapshot).startsWith(path.resolve(process.env.RUNNER_TEMP)+path.sep));
  await fs.mkdir('games/roms/'+directory,{recursive:true,mode:0o755});
  // The CI wrapper has umask 077; Nginx runs under another UID.
  await fs.chmod('games/roms/'+directory,0o755);
  const games=[];
  for(let i=0;i<size;i++){
    const suffix=String(i+1).padStart(4,'0'),rom=directory+'/fixture-'+suffix+'.bin';
    await fs.copyFile('games/roms/'+seed.rom,'games/roms/'+rom);
    await fs.chmod('games/roms/'+rom,0o644);
    games.push({...seed,id:ids[i],gameId:900001+i,title:'Synthetic catalog fixture '+suffix,rom,
      enabled:true,public:true,featured:false,demo:true,bios:[],sort:i+1,screenshots:[],description:'Deterministic homebrew catalog benchmark.'});
  }
  await fs.mkdir(snapshot,{recursive:true});
  for(const dir of ['games','public']) await fs.cp(dir,path.join(snapshot,dir),{recursive:true,force:true});
  await fs.mkdir(path.join(snapshot,'catalog'),{mode:0o755});
  await fs.writeFile(path.join(snapshot,'catalog/runtime-games.json'),JSON.stringify({games}),{mode:0o644});
  await fs.chmod(path.join(snapshot,'catalog'),0o755);
  await fs.chmod(path.join(snapshot,'catalog/runtime-games.json'),0o644);
} else if(mode==='measure') {
  async function get(endpoint){
    const start=performance.now();
    const response=await fetch(origin+endpoint,{signal:AbortSignal.timeout(20000),redirect:'error'});
    const bytes=await response.arrayBuffer(), elapsed=performance.now()-start;
    assert.equal(response.status,200,endpoint);
    const value=JSON.parse(Buffer.from(bytes).toString());
    if(endpoint==='/api/games') {
      assert.deepEqual(value.games.map(g=>g.id),ids);assert.ok(value.games.every(g=>g.publicVisible&&g.playable));
    } else if(endpoint==='/api/activity') assert.equal(value.real,true);
    return {ms:round(elapsed),bytes:bytes.byteLength,value};
  }
  async function measure(endpoint,concurrency,samples=20){
    const results=[];
    for(let n=0;n<samples;n+=concurrency){
      const batch=await Promise.all(Array.from({length:concurrency},()=>get(endpoint)));
      results.push(...batch); await pause(250);
    }
    const ms=results.map(x=>x.ms);
    return {count:ms.length,p95Ms:quantile(ms,.95),p50Ms:quantile(ms,.5),maxMs:Math.max(...ms),bytes:results[0].bytes};
  }
  assert.equal((await get('/readyz')).value.ok,true);
  assert.equal((await get('/api/games/'+ids[0])).value.game.id,ids[0]);
  let after=null,paged=[];
  do{
    const page=(await get('/api/v1/catalog/games?limit=30'+(after?'&after='+after:''))).value;
    paged.push(...page.games.map(g=>g.id));after=page.next;
    assert.ok(paged.length<=size);
  }while(after);
  assert.deepEqual(paged,ids);
  const rom=(await get('/api/games/'+ids[0])).value.game.romUrl;
  const range=await fetch(origin+rom,{headers:{Range:'bytes=0-15'}});
  assert.equal(range.status,206);assert.equal((await range.arrayBuffer()).byteLength,16);
  const results=[];
  for(let repeat=1;repeat<=2;repeat++) for(const concurrency of [1,4]){
    const catalog=await measure('/api/games',concurrency),activity=await measure('/api/activity',concurrency);
    results.push({repeat,concurrency,catalog,activity});
    console.log('RP02 PostgreSQL load '+JSON.stringify({size,repeat,concurrency,catalog,activity}));
  }
  const report={size,results,sustained:null};
  if(size===500){
    const containers=process.env.RP02_LOAD_CONTAINERS.split(' ');
    assert.equal(containers.length,2);
    const samples=[],resources=[];
    const deadline=Date.now()+60000;
    const sampling=(async()=>{while(Date.now()<deadline){
      const {stdout}=await exec('docker',['stats','--no-stream','--format','{{json .}}',...containers],{timeout:15000});
      resources.push({ts:Date.now(),containers:stdout.trim().split('\n').map(JSON.parse)});
      await pause(1000);
    }})();
    const workload=(async()=>{while(Date.now()<deadline){
      const batch=await Promise.all([get('/api/games'),get('/api/activity'),get('/api/games'),get('/api/activity')]);
      samples.push(...batch.map((x,i)=>({endpoint:i%2?'activity':'catalog',ms:x.ms})));await pause(250);
    }})();
    await Promise.all([sampling,workload]);
    assert.ok(resources.length>=5&&samples.length>=20);
    report.sustained={seconds:60,requests:samples.length,
      catalogP95Ms:quantile(samples.filter(x=>x.endpoint==='catalog').map(x=>x.ms),.95),
      activityP95Ms:quantile(samples.filter(x=>x.endpoint==='activity').map(x=>x.ms),.95),resources};
    console.log('RP02 PostgreSQL sustained '+JSON.stringify({...report.sustained,resources:resources.length}));
  }
  const output=path.join(process.env.RUNNER_TEMP,'rp02-pg-runtime');
  await fs.mkdir(output,{recursive:true});
  await fs.writeFile(path.join(output,'load-'+size+'.json'),JSON.stringify(report,null,2)+'\n');
} else throw Error('invalid mode');
