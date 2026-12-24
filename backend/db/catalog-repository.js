import { isDeepStrictEqual } from 'node:util';
import { randomUUID } from 'node:crypto';
import { canonical, uuid } from './legacy-import.js';
import { createFileOperations } from './file-operations.js';

const lockKey = '647292001722002';
const runtimeLease = '647292001722004';
const platforms = new Map(Object.entries({
  'Mega Drive':'megadrive','PlayStation':'ps1','Dreamcast':'dreamcast','NES':'nes',
  'SNES':'snes','Game Boy':'gb','Game Boy Advance':'gba','Nintendo 64':'n64','Arcade':'arcade'
}));
const metadataFields = ['description','history','year','players','license','tags','source','metadataSource','manualMetadataFields'];
const idPattern = /^[a-z0-9][a-z0-9-]{1,79}$/;
const fail = (message,status=400) => Object.assign(new Error(message),{status});
const unavailable = () => fail('catalog-unavailable',503);
const relative = value => typeof value === 'string' && !/[\\\u0000-\u001f\u007f]/.test(value) &&
  value.split('/').every(p=>p && p!=='.' && p!=='..');
function artPath(value, prefix) {
  if (!value || /^https?:\/\//i.test(value)) return null;
  if (typeof value !== 'string' || !value.startsWith('/'+prefix+'/') || /[?#]/.test(value)) throw fail('invalid-artwork');
  let parts;
  try { parts=value.slice(1).split('/').map(decodeURIComponent); } catch { throw fail('invalid-artwork'); }
  if(parts.some(p=>!p||p.startsWith('.')||/[\/\\\u0000-\u001f\u007f]/.test(p))) throw fail('invalid-artwork');
  return parts.join('/');
}
function validate(raw) {
  if (!raw || typeof raw.id!=='string' || !idPattern.test(raw.id) || !Number.isSafeInteger(raw.gameId) ||
      raw.gameId<=0 || typeof raw.title!=='string' || !raw.title.trim() || !platforms.has(raw.system) ||
      typeof raw.core!=='string' || !raw.core.trim() || !relative(raw.rom) ||
      !Number.isInteger(raw.sort??9999) || (raw.sort??9999)<-2147483648 || (raw.sort??9999)>2147483647) throw fail('invalid-catalog-record');
  const bios=raw.bios===undefined?[]:typeof raw.bios==='string'?[raw.bios]:raw.bios;
  if (!Array.isArray(bios)||bios.some(x=>!relative(x))||new Set(bios).size!==bios.length) throw fail('invalid-bios-path');
  for(const flag of ['public','enabled','experimental','demo','featured']) if(Object.hasOwn(raw,flag)&&typeof raw[flag]!=='boolean') throw fail('invalid-catalog-flag');
  if(raw.engine!==undefined&&(typeof raw.engine!=='string'||!raw.engine.trim())) throw fail('invalid-engine');
  return bios;
}

export function createPostgresCatalogRepository(pool, roots, { afterCommit } = {}) {
  const fileSystem=createFileOperations(roots);
  async function locked(work) {
    const c=await pool.connect(); let broken;
    try {
      await c.query('SELECT pg_advisory_lock($1::bigint)',[lockKey]);
      return await work(c);
    } catch(e) { if(e.code?.startsWith('08')) broken=e; throw e; }
    finally {
      try { await c.query('SELECT pg_advisory_unlock($1::bigint)',[lockKey]); }
      catch(e) { broken=e; }
      c.release(broken);
    }
  }
  async function tx(c,work) {
    await c.query('BEGIN');
    try { const result=await work(); await c.query('COMMIT'); return result; }
    catch(error) {
      // COMMIT may have succeeded even if its response was lost. Never remove
      // a staged file here; recovery examines durable intents on reconnect.
      await c.query('ROLLBACK').catch(()=>{});
      throw error;
    }
  }
  async function recover(c) {
    const {rows}=await c.query('SELECT id,operations FROM retro.file_operations ORDER BY created_at,id');
    for(const row of rows) {
      for(const operation of row.operations) await fileSystem.complete(operation);
      await c.query('DELETE FROM retro.file_operations WHERE id=$1',[row.id]);
    }
  }
  async function acquireRuntimeLease() {
    const client=await pool.connect();
    try {
      if (!(await client.query('SELECT pg_try_advisory_lock($1::bigint) AS ok',[runtimeLease])).rows[0].ok) throw unavailable();
    } catch(e) {client.release(e); throw e;}
    return client;
  }
  async function initialize({ cleanup=false }={}) {
    return locked(async c=>{
      const state=(await c.query(`SELECT
        (SELECT count(*) FROM retro.legacy_import)::int AS imported,
        (SELECT count(*) FROM retro.catalog_order)::int AS ordered,
        (SELECT count(*) FROM retro.game_variants)::int AS variants`)).rows[0];
      if (state.imported!==1 || state.ordered!==state.variants) throw unavailable();
      await recover(c);
      if(cleanup) await fileSystem.cleanUncommitted();
      await c.query('INSERT INTO retro.catalog_runtime(singleton) VALUES (true) ON CONFLICT DO NOTHING');
    });
  }
  async function assertReady(c=pool) {
    try {
      const {rows}=await c.query(`SELECT EXISTS(SELECT 1 FROM retro.catalog_runtime) AND
        NOT EXISTS(SELECT 1 FROM retro.file_operations) AS ok`);
      if (!rows[0].ok) throw unavailable();
    } catch { throw unavailable(); }
  }
  async function records(c,ids) {
    const {rows}=await c.query(`SELECT v.legacy_record AS record FROM retro.catalog_order o
      JOIN retro.game_variants v ON v.id=o.variant_id
      WHERE ($1::text[] IS NULL OR v.legacy_id=ANY($1::text[])) ORDER BY o.position`,[ids??null]);
    return rows.map(row=>row.record);
  }
  async function readRecords(ids) { await assertReady(); return records(pool,ids); }
  async function read(c=pool) {
    const metadata=(await c.query('SELECT catalog_metadata FROM retro.legacy_import WHERE singleton')).rows[0];
    if(!metadata) throw unavailable();
    return {...metadata.catalog_metadata,games:await records(c)};
  }

  async function mutate(mutator) {
    return locked(async c=>{
      // No new transaction until older committed file work completes.
      try { await recover(c); } catch { throw unavailable(); }
      await assertReady(c);
      const operations=[];
      function add(operation) {
        if(!operation) return false;
        if(operations.some(o=>o.root===operation.root&&o.target===operation.target)) throw fail('duplicate-file-operation',409);
        operations.push(operation);return true;
      }
      const files={
        publish:async(root,source,target,options)=>add(await fileSystem.preparePublish(root,source,target,options)),
        delete:async(root,target)=>add(await fileSystem.prepareDelete(root,target))
      };
      const result=await tx(c,async()=>{
        const data=await read(c), before=structuredClone(data.games);
        const value=await mutator(data,files);
        const ids=new Set(), saves=new Set();
        for(const raw of data.games) {
          if(ids.has(raw.id)||saves.has(raw.gameId)) throw fail('duplicate-game-identity',409);
          ids.add(raw.id); saves.add(raw.gameId);
        }
        const old=new Map(before.map(g=>[g.id,g]));
        const remaining=before.filter(g=>ids.has(g.id)).map(g=>g.id);
        if(!isDeepStrictEqual(data.games.filter(g=>old.has(g.id)).map(g=>g.id),remaining)) throw fail('catalog-reorder-unsupported');
        // Runtime asset metadata follows the same transaction as catalog references.
        async function asset(table,root,rel) {
          const found=(await c.query(`SELECT id FROM retro.${table} WHERE path=$1`,[rel])).rows[0];
          const publish=operations.find(o=>o.type==='publish'&&o.root===root&&o.target===rel);
          if(found&&!publish) return found.id;
          const info=publish?.next??await fileSystem.inspect(root,rel);
          return (await c.query(`INSERT INTO retro.${table}(id,path,byte_size,sha256) VALUES ($1,$2,$3,$4)
            ON CONFLICT(path) DO UPDATE SET byte_size=EXCLUDED.byte_size,sha256=EXCLUDED.sha256 RETURNING id`,
            [uuid(table,rel),rel,info?.bytes??null,info?.sha256??null])).rows[0].id;
        }
        // Keep anonymous launch aggregates when deleting a legacy variant.
        for(const raw of before.filter(g=>!ids.has(g.id))) {
          const variant=uuid('variant',raw.id);
          await c.query(`INSERT INTO retro.unmatched_launch_counts(legacy_id,day,launches)
            SELECT $1,day,launches FROM retro.daily_launch_counts WHERE variant_id=$2 AND launches>0
            ON CONFLICT(legacy_id,day) DO UPDATE SET launches=retro.unmatched_launch_counts.launches+EXCLUDED.launches`,[raw.id,variant]);
          await c.query('DELETE FROM retro.daily_launch_counts WHERE variant_id=$1',[variant]);
          await c.query('DELETE FROM retro.game_variants WHERE id=$1',[variant]);
          await c.query('DELETE FROM retro.games WHERE id=$1 AND NOT EXISTS(SELECT 1 FROM retro.game_variants WHERE game_id=$1)',[uuid('game',raw.id)]);
        }
        for(const raw of data.games) {
          const previous=old.get(raw.id);
          if(previous && canonical(previous)===canonical(raw)) continue;
          if(previous && previous.gameId!==raw.gameId) throw fail('save-identity-change',409);
          const bios=validate(raw), platform=platforms.get(raw.system), game=uuid('game',raw.id), variant=uuid('variant',raw.id);
          const metadata=Object.fromEntries(metadataFields.filter(k=>Object.hasOwn(raw,k)).map(k=>[k,raw[k]]));
          const rom=await asset('rom_assets','rom',raw.rom);
          await c.query('INSERT INTO retro.platforms(id,name) VALUES ($1,$2) ON CONFLICT(id) DO NOTHING',[platform,raw.system]);
          await c.query(`INSERT INTO retro.games(id,platform_id,title,sort_order,featured,metadata) VALUES ($1,$2,$3,$4,$5,$6)
            ON CONFLICT(id) DO UPDATE SET platform_id=EXCLUDED.platform_id,title=EXCLUDED.title,
            sort_order=EXCLUDED.sort_order,featured=EXCLUDED.featured,metadata=EXCLUDED.metadata,revision=retro.games.revision+1`,
            [game,platform,raw.title,raw.sort??9999,raw.featured===true,metadata]);
          await c.query(`INSERT INTO retro.game_variants(id,game_id,rom_asset_id,legacy_id,legacy_save_key,engine,core,region,version,enabled,public,demo,experimental,is_primary,legacy_record)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,true,$14)
            ON CONFLICT(id) DO UPDATE SET rom_asset_id=EXCLUDED.rom_asset_id,engine=EXCLUDED.engine,core=EXCLUDED.core,
            region=EXCLUDED.region,version=EXCLUDED.version,enabled=EXCLUDED.enabled,public=EXCLUDED.public,demo=EXCLUDED.demo,
            experimental=EXCLUDED.experimental,legacy_record=EXCLUDED.legacy_record,revision=retro.game_variants.revision+1`,
            [variant,game,rom,raw.id,raw.gameId,raw.engine??'emulatorjs',raw.core,
              typeof raw.region==='string'?raw.region:null,typeof raw.version==='string'?raw.version:null,
              raw.enabled!==false,raw.public!==false,raw.demo===true||Boolean(raw.tags?.includes('homebrew')),
              raw.experimental===true||raw.engine==='flycast-wasm',raw]);
          if(!previous) await c.query('INSERT INTO retro.catalog_order SELECT $1::uuid,COALESCE(MAX(position)+1,0) FROM retro.catalog_order',[variant]);
          await c.query('DELETE FROM retro.variant_bios WHERE variant_id=$1',[variant]);
          for(const [position,rel] of bios.entries()) await c.query('INSERT INTO retro.variant_bios VALUES ($1,$2,$3)',[variant,await asset('bios_assets','bios',rel),position]);
          const artwork=new Map();
          const addArt=(kind,value,prefix,managed)=>{
            const rel=artPath(value,prefix); if(rel) artwork.set(uuid('artwork',variant+':'+kind+':'+rel),{kind,rel,managed});
          };
          addArt('cover',raw.cover,'covers',raw.managedCover===true);
          for(const value of raw.screenshots??[]) addArt('screenshot',value,'screenshots',false);
          for(const kind of ['snap','title']) addArt(kind,raw.managedScreenshots?.[kind],'screenshots',true);
          await c.query('DELETE FROM retro.artwork WHERE variant_id=$1 AND NOT(id=ANY($2::uuid[]))',[variant,[...artwork.keys()]]);
          for(const [id,art] of artwork) await c.query(`INSERT INTO retro.artwork(id,variant_id,kind,path,managed) VALUES ($1,$2,$3,$4,$5)
            ON CONFLICT(id) DO UPDATE SET managed=EXCLUDED.managed`,[id,variant,art.kind,art.rel,art.managed]);
        }
        for(const operation of operations) {
          if(operation.type==='publish'&&operation.root==='bios') await asset('bios_assets','bios',operation.target);
          if(operation.type==='publish'&&operation.root==='rom') await asset('rom_assets','rom',operation.target);
          if(operation.type==='delete'&&operation.root==='rom') {
            const removed=await c.query(`DELETE FROM retro.rom_assets a WHERE path=$1
              AND NOT EXISTS(SELECT 1 FROM retro.game_variants WHERE rom_asset_id=a.id) RETURNING id`,[operation.target]);
            if(!removed.rowCount && (await c.query('SELECT id FROM retro.rom_assets WHERE path=$1',[operation.target])).rowCount) throw fail('asset-still-referenced',409);
          }
          if(operation.type==='delete'&&operation.root==='cover' &&
            (await c.query('SELECT id FROM retro.artwork WHERE path=$1 LIMIT 1',['covers/library/'+operation.target])).rowCount) throw fail('asset-still-referenced',409);
        }
        if(operations.length) await c.query('INSERT INTO retro.file_operations(id,operations) VALUES ($1,$2)',[randomUUID(),JSON.stringify(operations)]);
        return value;
      });
      await afterCommit?.(operations);
      try { await recover(c); } catch { throw unavailable(); }
      return result;
    });
  }
  async function recordLaunch(id) {
    return locked(async c=>{
      await assertReady(c);
      await c.query(`INSERT INTO retro.daily_launch_counts(variant_id,day,launches)
        SELECT id,(now() AT TIME ZONE 'UTC')::date,1 FROM retro.game_variants WHERE legacy_id=$1
        ON CONFLICT(variant_id,day) DO UPDATE SET launches=retro.daily_launch_counts.launches+1`,[id]);
    });
  }
  async function popular(cutoff,limit=6) {
    await assertReady();
    const {rows}=await pool.query(`SELECT legacy_id,sum(launches)::text AS launches FROM (
      SELECT v.legacy_id,c.launches FROM retro.daily_launch_counts c JOIN retro.game_variants v ON v.id=c.variant_id
      WHERE c.day >= $1::date
      UNION ALL SELECT legacy_id,launches FROM retro.unmatched_launch_counts WHERE day >= $1::date
    ) counts GROUP BY legacy_id ORDER BY sum(launches) DESC,legacy_id COLLATE "C" LIMIT $2`,
    [new Date(cutoff).toISOString().slice(0,10),limit]);
    return rows.map(row=>[row.legacy_id,Number(row.launches)]);
  }
  return { initialize, acquireRuntimeLease, assertReady, readRecords, mutate, recordLaunch, popular,
    read:async()=>{await assertReady();return read();}, files:fileSystem };
}
