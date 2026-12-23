import { createPool } from './connection.js';
import { importLegacy } from './legacy-import.js';
import { inventoryLegacy } from './legacy-inventory.js';

let pool;
try {
  const [mode,kind,root,...extra]=process.argv.slice(2);
  if(!['inventory','import'].includes(mode)||!['runtime','template','preset'].includes(kind)||!root||extra.length) {
    throw new Error('Usage: node db/import-cli.js inventory|import runtime|template|preset SNAPSHOT_ROOT');
  }
  let result;
  if(mode==='inventory') {
    const source=await inventoryLegacy(root,kind);
    result={status:'inventoried',sourceDigest:source.sourceDigest,manifest:source.manifest};
  } else {
    if(process.env.RP_DB_INTERNAL_STAGING!=='1'||process.env.RP_DB_HOST!=='postgres'||
       !/^rp02_import_[a-z0-9_]+$/.test(process.env.RP_DB_NAME||'')) throw new Error('IMPORT_REQUIRES_ISOLATED_STAGING_DATABASE');
    pool=createPool();
    result=await importLegacy(pool,root,kind);
  }
  // Explicit JSON output: manifest, paths, checksums, owners, counts, warnings;
  // never raw metadata, launch events, DB credentials or admin tokens.
  process.stdout.write(JSON.stringify(result)+'\n');
} catch(error) {
  // PostgreSQL error details may include source data; only emit its code.
  console.error('RETRO PORTAL · Legacy import | FAIL | '+(error.code||error.message));
  process.exitCode=1;
} finally {await pool?.end();}
