import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';

const stagePattern = /^\.rp02-stage-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const safeParts = value => typeof value === 'string' && !/[\\\u0000-\u001f\u007f]/.test(value) &&
  value.split('/').every(p => p && p !== '.' && p !== '..');
const conflict = () => Object.assign(new Error('file-operation-conflict'), { status: 409 });
const missing = error => error.code === 'ENOENT';
async function syncDir(dir) {
  const h = await fs.open(dir, constants.O_RDONLY|constants.O_DIRECTORY);
  try { await h.sync(); } finally { await h.close(); }
}
async function regular(file) {
  try { const stat = await fs.lstat(file); if (!stat.isFile()) throw conflict(); return stat; }
  catch (error) { if (missing(error)) return null; throw error; }
}
async function fingerprint(file, durable = false) {
  const stat = await regular(file);
  if (!stat) return null;
  const h = await fs.open(file, constants.O_RDONLY|constants.O_NOFOLLOW);
  try {
    const before = await h.stat();
    if (before.ino !== stat.ino || before.dev !== stat.dev) throw conflict();
    const hash = createHash('sha256');
    for await (const chunk of h.createReadStream({ autoClose: false })) hash.update(chunk);
    const after = await h.stat();
    if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) throw conflict();
    if (durable) await h.sync();
    return { bytes: before.size, sha256: hash.digest('hex') };
  } finally { await h.close(); }
}
const same = (a,b) => a === null || b === null ? a === b : a.bytes === b.bytes && a.sha256 === b.sha256;

export function createFileOperations(roots) {
  async function resolve(root, relative, { mkdir = false, staging = false } = {}) {
    if (!Object.hasOwn(roots, root) || !safeParts(relative)) throw conflict();
    const parts = relative.split('/');
    if (parts.slice(0,-1).some(p => p.startsWith('.')) ||
        (staging ? !stagePattern.test(parts.at(-1)) : parts.at(-1).startsWith('.'))) throw conflict();
    let dir = path.resolve(roots[root]);
    if (!(await fs.lstat(dir)).isDirectory()) throw conflict();
    for (const segment of parts.slice(0,-1)) {
      const next = path.join(dir, segment);
      if (mkdir) {
        try { await fs.mkdir(next); await syncDir(dir); }
        catch (error) { if (error.code !== 'EEXIST') throw error; }
      }
      try { if (!(await fs.lstat(next)).isDirectory()) throw conflict(); }
      catch (error) { if (missing(error)) return null; throw error; }
      dir = next;
    }
    return path.join(dir, parts.at(-1));
  }
  async function inspect(root, relative) {
    const full = await resolve(root, relative);
    return full ? fingerprint(full) : null;
  }
  async function allocate(root, relative) {
    const target = await resolve(root, relative, { mkdir:true });
    const name = '.rp02-stage-'+randomUUID();
    const source = path.posix.join(path.posix.dirname(relative), name).replace(/^\.\//,'');
    return { source, file: path.join(path.dirname(target), name) };
  }
  async function preparePublish(root, source, target, { replace = false, expected = null } = {}) {
    const from = await resolve(root, source, {staging:true}), to = await resolve(root, target);
    if (!from || !to || path.dirname(from) !== path.dirname(to)) throw conflict();
    const next = await fingerprint(from,true);
    if (!next || (expected && !same(next,expected))) throw conflict();
    await syncDir(path.dirname(from));
    const previous = await fingerprint(to);
    if (previous && !replace && !same(previous,next)) throw conflict();
    return { type:'publish', root, source, target, previous, next };
  }
  async function prepareDelete(root, target) {
    const file = await resolve(root,target);
    const previous = file ? await fingerprint(file) : null;
    return previous ? {type:'delete',root,target,previous} : null;
  }
  async function complete(op) {
    if (!['publish','delete'].includes(op.type)) throw conflict();
    const target = await resolve(op.root,op.target);
    if (!target) { if (op.type === 'delete') return; throw conflict(); }
    const current = await fingerprint(target);
    if (op.type === 'delete') {
      if (current && !same(current,op.previous)) throw conflict();
      if (current) await fs.unlink(target);
      await syncDir(path.dirname(target));
      return;
    }
    const source = await resolve(op.root,op.source,{staging:true});
    if (!source || path.dirname(source)!==path.dirname(target)) throw conflict();
    const pending = await fingerprint(source);
    if (!pending) {
      if (!same(current,op.next)) throw conflict();
      await syncDir(path.dirname(target)); return;
    }
    if (!same(pending,op.next) || (!same(current,op.previous) && !same(current,op.next))) throw conflict();
    // Atomic publication also restores the staged file's expected permissions.
    await fs.rename(source,target);
    await syncDir(path.dirname(target));
  }
  // Only called at exclusive startup, after committed operations are replayed.
  // Uncommitted uploads are hidden and never become catalog entries.
  async function cleanUncommitted() {
    async function walk(dir) {
      for (const entry of await fs.readdir(dir,{withFileTypes:true})) {
        const full=path.join(dir,entry.name);
        if(entry.isDirectory()&&!entry.name.startsWith('.')) await walk(full);
        else if(entry.isFile() && (stagePattern.test(entry.name) ||
          /^\.rp02-stage-[0-9a-f-]{36}\.upload-[0-9a-f-]{36}$/.test(entry.name))) {
          await fs.unlink(full); await syncDir(dir);
        }
      }
    }
    for(const root of Object.values(roots)) {
      if (!(await fs.lstat(root)).isDirectory()) throw conflict();
      await walk(root);
    }
  }
  return { inspect, allocate, preparePublish, prepareDelete, complete, cleanUncommitted };
}
