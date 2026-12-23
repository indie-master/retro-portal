import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';

const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const digest = value => createHash('sha256').update(value).digest('hex');
const own = (o,k) => Object.hasOwn(o,k);
const validId = value => typeof value === 'string' && /^[a-z0-9][a-z0-9-]{1,79}$/.test(value);
const platformNames = new Map([
  ['Mega Drive','megadrive'],['PlayStation','ps1'],['Dreamcast','dreamcast'],['NES','nes'],
  ['SNES','snes'],['Game Boy','gb'],['Game Boy Advance','gba'],['Nintendo 64','n64'],['Arcade','arcade']
]);
const kinds = new Map([['runtime','catalog/runtime-games.json'],['template','catalog/games.json'],['preset','catalog/presets/curated-classics.json']]);
const rel = value => typeof value === 'string' && value.length > 0 &&
  !/[\u0000-\u001f\u007f\\]/.test(value) && !/^[A-Za-z]:/.test(value) &&
  value.split('/').every(p => p && p !== '.' && p !== '..');
function refuse(code, context='') { throw new Error(`${code}${context ? ': '+context : ''}`); }
const stableStat = s => [s.dev,s.ino,s.size,s.mtimeMs,s.ctimeMs,s.uid,s.gid,s.mode].join(':');
const compare = (a,b) => a < b ? -1 : a > b ? 1 : 0;

export async function inventoryLegacy(root, kind) {
  if (!kinds.has(kind)) refuse('INVALID_SOURCE_KIND');
  root = path.resolve(root);
  if (await fs.realpath(root) !== root) refuse('UNSAFE_SNAPSHOT_ROOT');
  const files = new Map(), checks = new Map(), warnings = [];
  const warn = (code, context) => warnings.push({code,context});
  async function locate(relative) {
    if (!rel(relative)) refuse('UNSAFE_PATH');
    let target = root;
    for (const [i,part] of relative.split('/').entries()) {
      target = path.join(target,part);
      let s;
      try { s=await fs.lstat(target); }
      catch (e) { if(e.code==='ENOENT') return null; throw e; }
      if (s.isSymbolicLink()) refuse('SYMLINK_PATH');
      if (i < relative.split('/').length-1 && !s.isDirectory()) refuse('INVALID_PARENT');
    }
    return target;
  }
  async function inspect(relative, json=false, required=false) {
    if (files.has(relative) && !json) return files.get(relative);
    const target = await locate(relative);
    if (!target) {
      if(required) refuse('SOURCE_MISSING',relative);
      const item={path:relative,missing:true}; files.set(relative,item); return item;
    }
    const pre=await fs.lstat(target);
    if(!pre.isFile()) refuse('INVALID_FILE_TYPE');
    const handle=await fs.open(target,constants.O_RDONLY|constants.O_NOFOLLOW);
    try {
      const first=await handle.stat();
      if(stableStat(pre)!==stableStat(first)) refuse('SOURCE_CHANGED');
      if (!Number.isSafeInteger(first.size)) refuse('FILE_TOO_LARGE');
      if(json && first.size > 32*1024*1024) refuse('JSON_TOO_LARGE',relative);
      let data, sha;
      if(json) { data=await handle.readFile(); sha=digest(data); }
      else {
        const h=createHash('sha256');
        for await (const chunk of handle.createReadStream({autoClose:false})) h.update(chunk);
        sha=h.digest('hex');
      }
      const last=await handle.stat(), after=await fs.lstat(target);
      if(stableStat(first)!==stableStat(last)||stableStat(first)!==stableStat(after)) refuse('SOURCE_CHANGED');
      const item={path:relative,bytes:first.size,sha256:sha,uid:first.uid,gid:first.gid,mode:first.mode&0o7777};
      files.set(relative,item);checks.set(relative,stableStat(first));
      if(json) {
        try { return {item,value:JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data))}; }
        catch { refuse('INVALID_JSON',relative); }
      }
      return item;
    } finally { await handle.close(); }
  }
  // All local assets in these roots, not just currently referenced files.
  async function walk(relative) {
    const target=await locate(relative);
    if (!target) { warn('MISSING_ASSET_ROOT',relative); return; }
    const s=await fs.lstat(target);
    if(!s.isDirectory()) refuse('INVALID_ASSET_ROOT');
    const signature=stableStat(s);checks.set(relative,signature);
    for(const name of (await fs.readdir(target)).sort(compare)) {
      const child=relative+'/'+name, full=await locate(child);
      if(!full) refuse('SOURCE_CHANGED');
      if((await fs.lstat(full)).isDirectory()) await walk(child);
      else await inspect(child);
    }
    if(stableStat(await fs.lstat(target))!==signature) refuse('SOURCE_CHANGED');
  }
  const catalog=await inspect(kinds.get(kind),true,true);
  if(!object(catalog.value)||!Array.isArray(catalog.value.games)) refuse('INVALID_GAMES_ARRAY');
  const {games,...catalogMetadata}=catalog.value;
  if(!games.length) refuse('EMPTY_CATALOG');
  const records=[], ids=new Set(), keys=new Set(), referenced=new Set();
  async function asset(relative,context) {
    referenced.add(relative);
    const item=await inspect(relative);
    if(item.missing) warn('MISSING_ASSET',context);
    return item;
  }
  function artworkPath(value,prefix,context) {
    if(typeof value!=='string') refuse('INVALID_ARTWORK',context);
    if(!value) return null;
    if(/^https?:\/\//i.test(value)) {warn('UNSUPPORTED_REMOTE_ARTWORK',context);return null;}
    if(!value.startsWith('/'+prefix+'/')||/[?#]/.test(value)) refuse('UNSAFE_ARTWORK',context);
    let parts;
    try {parts=value.slice(1).split('/').map(decodeURIComponent);} catch {refuse('UNSAFE_ARTWORK',context);}
    if(parts.some(p=>!p||p.startsWith('.')||/[\/\\\u0000-\u001f\u007f]/.test(p))) refuse('UNSAFE_ARTWORK',context);
    return parts.join('/');
  }
  for(const [i,raw] of games.entries()) {
    const ctx='row '+i;
    if(!object(raw)||!validId(raw.id)||!Number.isSafeInteger(raw.gameId)||raw.gameId<=0) refuse('INVALID_IDENTITY',ctx);
    if(ids.has(raw.id)||keys.has(raw.gameId)) refuse('DUPLICATE_IDENTITY',ctx);
    ids.add(raw.id);keys.add(raw.gameId);
    if(typeof raw.title!=='string'||!raw.title.trim()||typeof raw.core!=='string'||!raw.core.trim()||!platformNames.has(raw.system)) refuse('INVALID_REQUIRED_FIELD',ctx);
    if(own(raw,'engine')&&(typeof raw.engine!=='string'||!raw.engine.trim())) refuse('INVALID_ENGINE',ctx);
    for(const flag of ['public','enabled','experimental','demo','featured','managedCover','listedWhenMissing']) {
      if(own(raw,flag)&&typeof raw[flag]!=='boolean') refuse('AMBIGUOUS_FLAG',ctx+' '+flag);
    }
    if(own(raw,'controls')&&!object(raw.controls)) refuse('INVALID_CONTROLS',ctx);
    if(own(raw,'tags')&&(!Array.isArray(raw.tags)||raw.tags.some(tag=>typeof tag!=='string'))) refuse('INVALID_TAGS',ctx);
    const sort=raw.sort??9999;
    if(!Number.isInteger(sort)||sort< -2147483648||sort>2147483647) refuse('INVALID_SORT',ctx);
    if(!rel(raw.rom)) refuse('UNSAFE_ROM',ctx);
    const bios=raw.bios===undefined?[]:typeof raw.bios==='string'?[raw.bios]:raw.bios;
    if(!Array.isArray(bios)||bios.some(p=>!rel(p))||new Set(bios).size!==bios.length) refuse('INVALID_BIOS',ctx);
    const rom=await asset('games/roms/'+raw.rom,ctx+' rom');
    const biosFiles=[];for(const [j,p] of bios.entries()) biosFiles.push(await asset('games/bios/'+p,ctx+' bios '+j));
    const art=[], seen=new Set();
    async function addArt(value,type,managed) {
      const p=artworkPath(value,type==='cover'?'covers':'screenshots',ctx+' '+type);
      if(!p) return;
      if(seen.has(type+':'+p)) {warn('DUPLICATE_ARTWORK_REFERENCE',ctx);return;}
      seen.add(type+':'+p);
      art.push({kind:type,path:p,managed,file:await asset('public/'+p,ctx+' '+type)});
    }
    if(own(raw,'cover')) await addArt(raw.cover,'cover',raw.managedCover===true);
    if(own(raw,'screenshots')) {
      if(!Array.isArray(raw.screenshots)) refuse('INVALID_SCREENSHOTS',ctx);
      for(const value of raw.screenshots) await addArt(value,'screenshot',false);
    }
    if(own(raw,'managedScreenshots')) {
      if(!object(raw.managedScreenshots)) refuse('INVALID_MANAGED_SCREENSHOTS',ctx);
      for(const type of ['snap','title']) if(own(raw.managedScreenshots,type)) await addArt(raw.managedScreenshots[type],type,true);
    }
    records.push({raw,platform:platformNames.get(raw.system),sort,rom,biosFiles,art,
      enabled:raw.enabled!==false,public:raw.public!==false,experimental:raw.experimental===true||raw.engine==='flycast-wasm',
      demo:raw.demo===true||Boolean(raw.tags?.includes('homebrew'))});
  }
  const counters=new Map();
  let imageSources=null, launches=0, unmatched=0;
  if(kind==='runtime') {
    const stats=await inspect('catalog/stats.json',true);
    if(stats.value!==undefined) {
      if(!object(stats.value)||!Array.isArray(stats.value.launches)) refuse('INVALID_STATS');
      for(const event of stats.value.launches) {
        if(!object(event)||!validId(event.gameId)||!Number.isSafeInteger(event.ts)||event.ts<0||event.ts>253402300799999) refuse('INVALID_LAUNCH');
        const day=new Date(event.ts).toISOString().slice(0,10);
        const key=event.gameId+':'+day;
        counters.set(key,{legacyId:event.gameId,day,count:(counters.get(key)?.count??0)+1});
        launches++;if(!ids.has(event.gameId)) unmatched++;
      }
    }
    const source=await inspect('catalog/image-sources.json',true);
    if(source.value!==undefined) {
      if(!object(source.value)&&!Array.isArray(source.value)) refuse('INVALID_IMAGE_SOURCES');
      imageSources=source.value;
    }
    // Inventory historic inputs; do not import personal or unknown activity.
    for(const file of ['metadata-proposals.json','activity.json']) {
      const info=await inspect('catalog/'+file);
      if(!info.missing) warn('RETAIN_SOURCE_ONLY',file);
    }
  }
  for(const directory of ['games/roms','games/bios','public/covers','public/screenshots']) await walk(directory);
  // Validate source is still the inspected snapshot. A quiescent immutable source
  // is mandatory; this is not an adversarial race-proof filesystem snapshot.
  for(const [p,signature] of checks) {
    const target=await locate(p);
    if(!target||stableStat(await fs.lstat(target))!==signature) refuse('SOURCE_CHANGED');
  }
  for(const [p,info] of files) if(info.missing&&await locate(p)) refuse('SOURCE_CHANGED');
  const inventory=[...files.values()].sort((a,b)=>compare(a.path,b.path));
  const manifest={version:1,kind,catalogSha256:catalog.item.sha256,records:records.length,launches,unmatched,
    files:inventory,referenced:referenced.size,warnings,unreferencedAssets:inventory.filter(f=>!f.missing&&!f.path.startsWith('catalog/')&&!referenced.has(f.path)).length};
  return {manifest,sourceDigest:digest(JSON.stringify(manifest)),records,catalogMetadata,imageSources,counters:[...counters.values()]};
}
