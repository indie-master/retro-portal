import { createHash } from 'node:crypto';
import { transaction } from './connection.js';
import { inventoryLegacy } from './legacy-inventory.js';

const tables=['platforms','games','rom_assets','bios_assets','game_variants','variant_bios','artwork','daily_launch_counts','unmatched_launch_counts'];
const hash=s=>createHash('sha256').update(s).digest('hex');
export function uuid(namespace,key) {
  const h=hash('retro-portal-legacy-v1:'+namespace+':'+key).slice(0,32);
  // UUID version 8: application-defined deterministic SHA-256 namespace.
  return h.slice(0,8)+'-'+h.slice(8,12)+'-8'+h.slice(13,16)+'-a'+h.slice(17,20)+'-'+h.slice(20);
}
export function canonical(value) {
  if(Array.isArray(value)) return '['+value.map(canonical).join(',')+']';
  if(value!==null&&typeof value==='object') return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
  return JSON.stringify(value);
}
const sorted=rows=>rows.map(canonical).sort();
function project(source) {
  const out=Object.fromEntries(tables.map(t=>[t,[]]));
  const platforms=new Set(),assets=new Map(),variants=new Map();
  function asset(kind,relative,file) {
    const id=uuid(kind,relative);
    if(!assets.has(id)) {
      assets.set(id,true);
      out[kind].push({id,path:relative,byte_size:file.missing?null:file.bytes,sha256:file.missing?null:file.sha256});
    }
    return id;
  }
  for(const r of source.records) {
    const raw=r.raw,id=uuid('game',raw.id),variant=uuid('variant',raw.id);
    variants.set(raw.id,variant);
    if(!platforms.has(r.platform)) {
      platforms.add(r.platform);out.platforms.push({id:r.platform,name:raw.system});
    }
    const metadata={};
    for(const key of ['description','history','year','players','license','tags','source','metadataSource','manualMetadataFields']) {
      if(Object.hasOwn(raw,key)) metadata[key]=raw[key];
    }
    out.games.push({id,platform_id:r.platform,title:raw.title,sort_order:r.sort,featured:raw.featured===true,metadata,revision:0});
    out.game_variants.push({id:variant,game_id:id,rom_asset_id:asset('rom_assets',raw.rom,r.rom),legacy_id:raw.id,
      legacy_save_key:raw.gameId,engine:raw.engine??'emulatorjs',core:raw.core,region:typeof raw.region==='string'?raw.region:null,
      version:typeof raw.version==='string'?raw.version:null,enabled:r.enabled,public:r.public,demo:r.demo,
      experimental:r.experimental,is_primary:true,legacy_record:raw,revision:0});
    for(const [position,file] of r.biosFiles.entries()) {
      const relative=file.path.slice('games/bios/'.length);
      out.variant_bios.push({variant_id:variant,bios_asset_id:asset('bios_assets',relative,file),position});
    }
    for(const art of r.art) out.artwork.push({id:uuid('artwork',variant+':'+art.kind+':'+art.path),variant_id:variant,
      kind:art.kind,path:art.path,managed:art.managed,provenance:{inventory:art.file}});
  }
  for(const c of source.counters) {
    if(variants.has(c.legacyId)) out.daily_launch_counts.push({variant_id:variants.get(c.legacyId),day:c.day,launches:c.count});
    else out.unmatched_launch_counts.push({legacy_id:c.legacyId,day:c.day,launches:c.count});
  }
  return out;
}

async function readTarget(client) {
  const result={};
  for(const table of tables) {
    // Table identifiers come only from the fixed list above.
    const {rows}=await client.query(`SELECT to_jsonb(t) AS item FROM retro.${table} t`);
    result[table]=rows.map(r=>r.item);
  }
  return result;
}
const targetDigest=data=>hash(canonical(Object.fromEntries(tables.map(t=>[t,sorted(data[t])]))));
function verifyProjection(actual,expected) {
  for(const table of tables) {
    const rows=actual[table].map(row=>{
      if(table==='games') {const {created_at,...rest}=row;return rest;}
      return row;
    });
    if(canonical(sorted(rows))!==canonical(sorted(expected[table]))) throw new Error('TARGET_PROJECTION_MISMATCH: '+table);
  }
}

export async function importLegacy(pool,root,kind,{afterWrite}={}) {
  // All disk scanning happens before the write transaction; source must be an
  // immutable snapshot. No writes, copying or deleting of legacy files.
  const source=await inventoryLegacy(root,kind);
  const expected=project(source);
  return transaction(pool,async client=>{
    await client.query("SELECT pg_advisory_xact_lock($1::bigint)",['647292001722002']);
    // Block other writers even if they do not participate in the advisory lock.
    await client.query('LOCK TABLE '+[...tables,'legacy_import'].map(t=>'retro.'+t).join(', ')+' IN SHARE ROW EXCLUSIVE MODE');
    if ((await client.query('SELECT singleton FROM retro.catalog_runtime')).rowCount) throw new Error('RUNTIME_ALREADY_ACTIVATED');
    const ledger=(await client.query('SELECT * FROM retro.legacy_import WHERE singleton')).rows[0];
    async function seedOrder() {
      const expectedOrder=source.records.map((r,position)=>({variant_id:uuid('variant',r.raw.id),position:String(position)}));
      const actualOrder=(await client.query('SELECT variant_id,position FROM retro.catalog_order ORDER BY position')).rows;
      if(actualOrder.length) {
        if(canonical(actualOrder)!==canonical(expectedOrder)) throw new Error('CATALOG_ORDER_DRIFT');
      } else for(const row of expectedOrder) await client.query('INSERT INTO retro.catalog_order VALUES ($1,$2)',[row.variant_id,row.position]);
    }
    const before=await readTarget(client);
    if(ledger) {
      if(ledger.source_digest!==source.sourceDigest||ledger.source_kind!==kind||
         canonical(ledger.manifest)!==canonical(source.manifest)||
         canonical(ledger.catalog_metadata)!==canonical(source.catalogMetadata)||
         canonical(ledger.image_sources)!==canonical(source.imageSources)) throw new Error('SOURCE_SNAPSHOT_MISMATCH');
      if(ledger.target_digest!==targetDigest(before)) throw new Error('TARGET_DRIFT');
      verifyProjection(before,expected);
      await seedOrder();
      return {status:'unchanged',sourceDigest:source.sourceDigest,targetDigest:ledger.target_digest,manifest:source.manifest};
    }
    if(tables.some(table=>before[table].length)) throw new Error('TARGET_NOT_EMPTY');
    let writes=0;
    for(const table of tables) for(const row of expected[table]) {
      // Column names are derived only from the internal projection above;
      // all source values are PostgreSQL parameters.
      const columns=Object.keys(row);
      await client.query(`INSERT INTO retro.${table}(${columns.join(',')}) VALUES (${columns.map((_,i)=>'$'+(i+1)).join(',')})`,Object.values(row));
      await afterWrite?.(++writes);
    }
    const actual=await readTarget(client);
    verifyProjection(actual,expected);
    const target=targetDigest(actual);
    await seedOrder();
    await client.query('INSERT INTO retro.legacy_import(source_kind,source_digest,manifest,catalog_metadata,image_sources,target_digest) VALUES ($1,$2,$3,$4,$5,$6)',
      [kind,source.sourceDigest,source.manifest,source.catalogMetadata,source.imageSources===null?null:JSON.stringify(source.imageSources),target]);
    return {status:'imported',sourceDigest:source.sourceDigest,targetDigest:target,manifest:source.manifest};
  });
}
