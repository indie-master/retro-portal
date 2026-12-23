import fs from 'node:fs/promises';
import crypto from 'node:crypto';

/** Single-process serialized JSON read-modify-write boundary. */
export function createJsonRepository(file, { decode, fallback, beforeSave = data => data, io = fs }) {
  let queue = Promise.resolve();
  async function read() {
    try { return decode(JSON.parse(await io.readFile(file, 'utf8'))); }
    catch (error) {
      if (fallback && error.code === 'ENOENT') return fallback();
      throw error;
    }
  }
  async function save(data) {
    const temporary = `${file}.tmp-${crypto.randomUUID()}`;
    try {
      await io.writeFile(temporary, `${JSON.stringify(beforeSave(data), null, 2)}\n`, { mode: 0o600, flag: 'wx' });
      await io.rename(temporary, file);
    } catch (error) {
      await io.rm(temporary, { force: true });
      throw error;
    }
  }
  // afterCommit runs in the same queue, but never rolls back an already committed catalog.
  function mutate(mutator, { rollback, afterCommit } = {}) {
    const task = queue.then(async () => {
      const data = await read();
      let result;
      try {
        result = await mutator(data);
        await save(data);
      } catch (error) {
        if (rollback) await rollback();
        throw error;
      }
      if (afterCommit) await afterCommit();
      return result;
    });
    queue = task.catch(() => {});
    return task;
  }
  return { read, mutate };
}

export function createCatalogRepository(file, options = {}) {
  return createJsonRepository(file, {
    ...options,
    decode(data) {
      if (!Array.isArray(data?.games)) throw new Error('catalog.games must be an array');
      return data;
    }
  });
}

export function createStatsRepository(file, options = {}) {
  return createJsonRepository(file, {
    ...options,
    decode: data => ({ launches: Array.isArray(data.launches) ? data.launches : [] }),
    fallback: () => ({ launches: [] }),
    beforeSave: data => ({ launches: data.launches.filter(item => Number(item.ts) >= Date.now() - 90 * 86400_000).slice(-20000) })
  });
}
