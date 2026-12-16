'use strict';

// RP-01 read-only contract probe, not a PostgreSQL importer.
// Findings contain row indexes and codes, never tokens or raw record values.
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const own = (o, k) => Object.hasOwn(o, k);
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);

function relative(value) {
  return typeof value === 'string' && value.length > 0 &&
    !/[\u0000-\u001f\u007f\\]/.test(value) && !/^[A-Za-z]:/.test(value) &&
    value.split('/').every(part => part && part !== '.' && part !== '..');
}
async function asset(root, value) {
  if (!relative(value)) return 'UNSAFE_PATH';
  const base = path.resolve(root);
  // Reject a symlink in any component including the supplied root itself.
  if (await fs.realpath(base).catch(() => null) !== base) return 'INVALID_ASSET_ROOT';
  let target = base;
  const parts = value.split('/');
  for (let i = 0; i < parts.length; i++) {
    target = path.join(target, parts[i]);
    let stat;
    try { stat = await fs.lstat(target); }
    catch (error) { if (error.code === 'ENOENT') return 'MISSING_ASSET'; throw error; }
    if (stat.isSymbolicLink()) return 'SYMLINK_ASSET';
    if (i < parts.length - 1 ? !stat.isDirectory() : !stat.isFile()) return 'INVALID_ASSET_TYPE';
  }
  return null;
}
async function inspectLegacy(bytes, roots) {
  const report = { schema: 1, sourceSha256: crypto.createHash('sha256').update(bytes).digest('hex'),
    count: 0, blockers: [], warnings: [], identity: [], ok: false };
  const flag = (severity, code, row, field) => report[severity].push({ code, row, field });
  let data;
  try { data = JSON.parse(bytes.toString('utf8')); }
  catch { flag('blockers', 'INVALID_JSON', null, 'catalog'); return report; }
  if (!object(data) || !Array.isArray(data.games)) {
    flag('blockers', 'INVALID_GAMES_ARRAY', null, 'games'); return report;
  }
  report.count = data.games.length;
  const ids = new Set(), gameIds = new Set(), roms = new Set();
  for (const [row, game] of data.games.entries()) {
    if (!object(game)) { flag('blockers', 'INVALID_RECORD', row, 'game'); continue; }
    if (typeof game.id !== 'string' || !/^[a-z0-9][a-z0-9-]{1,79}$/.test(game.id)) {
      flag('blockers', 'INVALID_ID', row, 'id');
    } else {
      if (ids.has(game.id)) flag('blockers', 'DUPLICATE_ID', row, 'id');
      ids.add(game.id);
    }
    if (!Number.isSafeInteger(game.gameId) || game.gameId <= 0) {
      flag('blockers', 'INVALID_GAME_ID', row, 'gameId');
    } else {
      if (gameIds.has(game.gameId)) flag('blockers', 'DUPLICATE_GAME_ID', row, 'gameId');
      gameIds.add(game.gameId);
    }
    for (const field of ['title', 'system', 'core']) {
      if (typeof game[field] !== 'string' || !game[field].trim()) flag('blockers', 'INVALID_REQUIRED_FIELD', row, field);
    }
    for (const field of ['public', 'enabled', 'experimental', 'demo', 'featured']) {
      if (own(game, field) && typeof game[field] !== 'boolean') flag('blockers', 'AMBIGUOUS_FLAG', row, field);
    }
    if (game.controls !== undefined && !object(game.controls)) flag('blockers', 'INVALID_CONTROLS', row, 'controls');
    const bios = game.bios === undefined ? [] : typeof game.bios === 'string' ? [game.bios] : game.bios;
    if (!Array.isArray(bios)) flag('blockers', 'INVALID_BIOS_LIST', row, 'bios');
    const refs = [{ field: 'rom', root: roots.rom, value: game.rom }];
    if (Array.isArray(bios)) for (const value of bios) refs.push({ field: 'bios', root: roots.bios, value });
    for (const ref of refs) {
      const code = await asset(ref.root, ref.value);
      if (code) flag(code === 'MISSING_ASSET' ? 'warnings' : 'blockers', code, row, ref.field);
    }
    if (relative(game.rom)) {
      if (roms.has(game.rom)) flag('warnings', 'SHARED_ROM_REFERENCE', row, 'rom');
      roms.add(game.rom);
    }
    // Capture only semantic state and a hash of the full raw record. Unknown
    // fields are deliberately not projected away; future import must preserve them.
    report.identity.push({ row,
      recordSha256: crypto.createHash('sha256').update(JSON.stringify(game)).digest('hex'),
      public: game.public !== false, enabled: game.enabled !== false,
      experimental: game.engine === 'flycast-wasm' || game.experimental === true });
  }
  report.ok = report.blockers.length === 0;
  return report;
}
module.exports = { inspectLegacy };
