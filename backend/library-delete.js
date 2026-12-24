import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

function relative(value) {
  if (typeof value !== 'string' || !value) return null;
  const parts = value.replaceAll('\\', '/').replace(/^\/+/, '').split('/');
  return parts.some(part => !part || part === '.' || part === '..' || part.includes('\0')) ? null : parts.join('/');
}

function coverRelative(value) {
  if (typeof value !== 'string' || !value.startsWith('/covers/library/')) return null;
  try { return relative(decodeURIComponent(value.slice('/covers/library/'.length))); }
  catch { return null; }
}

export function createLibraryDelete({ repository, romRoot, coverRoot, io = fs }) {
  /** @returns {Promise<import("../shared/legacy-api.js").DeleteResponse>} */
  return async function remove(id, purge) {
    const staged = [];
    async function stage(root, name, label) {
      const safe = relative(name);
      if (!safe) return;
      const parts = safe.split('/');
      let target = root;
      try {
        for (const part of parts.slice(0, -1)) {
          target = path.join(target, part);
          if (!(await io.lstat(target)).isDirectory()) return;
        }
        target = path.join(target, parts.at(-1));
        if (!(await io.lstat(target)).isFile()) return;
        const temporary = path.join(path.dirname(target), `.delete-${crypto.randomUUID()}-${path.basename(target)}`);
        await io.rename(target, temporary);
        staged.push({ target, temporary, label });
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    return repository.mutate(async (data, files) => {
      const index = data.games.findIndex(game => game.id === id);
      if (index < 0) throw Object.assign(new Error('game-not-found'), { status: 404 });
      const [game] = data.games.splice(index, 1);
      if (purge && !game.demo && !(files && game.tags?.includes('homebrew'))) {
        const rom = relative(game.rom);
        const cover = coverRelative(game.cover);
        if (rom && !data.games.some(other => relative(other.rom) === rom)) {
          if (files) { if (await files.delete('rom',rom)) staged.push({label:`rom:${game.rom}`}); }
          else await stage(romRoot, rom, `rom:${game.rom}`);
        }
        if (cover && !data.games.some(other => coverRelative(other.cover) === cover ||
          (files && coverRelative(other.pendingMetadata?.cover) === cover))) {
          if (files) { if (await files.delete('cover',cover)) staged.push({label:`cover:${cover}`}); }
          else await stage(coverRoot, cover, `cover:${cover}`);
        }
      }
      return { ok: true, id, purge, removed: staged.map(item => item.label) };
    }, {
      rollback: async () => {
        for (const { target, temporary } of staged.reverse()) await io.rename(temporary, target);
      },
      afterCommit: async () => {
        // A cleanup error must not undo the committed JSON or silently discard data.
        for (const { temporary } of staged) await io.unlink(temporary);
      }
    });
  };
}
