import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { transaction } from './connection.js';

const migrationDirectory = fileURLToPath(new URL('./migrations/', import.meta.url));
const lockKey = '647292001722002'; // reserved for this schema, transaction-scoped

export async function loadMigrations(directory = migrationDirectory) {
  const names = (await readdir(directory)).sort();
  if (!names.length || names.some(name => !/^\d{4}_[a-z0-9_]+\.sql$/.test(name))) {
    throw new Error('Invalid migration file set');
  }
  return Promise.all(names.map(async (name, index) => {
    const version = Number(name.slice(0, 4));
    if (version !== index + 1) throw new Error('Migration sequence must be contiguous from 0001');
    const sql = await readFile(join(directory, name), 'utf8');
    if (!sql.trim()) throw new Error('Empty migration');
    return { version, name, sql, checksum: createHash('sha256').update(sql).digest('hex') };
  }));
}

export async function migrate(pool, directory) {
  const migrations = await loadMigrations(directory);
  return transaction(pool, async client => {
    await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [lockKey]);
    await client.query(`CREATE TABLE IF NOT EXISTS public.retro_schema_migrations (
      version integer PRIMARY KEY CHECK (version > 0),
      name text NOT NULL UNIQUE,
      checksum text NOT NULL CHECK (checksum ~ '^[0-9a-f]{64}$'),
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const { rows } = await client.query('SELECT version, name, checksum FROM public.retro_schema_migrations ORDER BY version');
    for (let i = 0; i < rows.length; i++) {
      const actual = rows[i], expected = migrations[i];
      if (!expected || actual.version !== expected.version || actual.name !== expected.name || actual.checksum !== expected.checksum) {
        throw new Error('Migration ledger mismatch (unknown, missing or modified migration)');
      }
    }
    const applied = [];
    for (const migration of migrations.slice(rows.length)) {
      await client.query(migration.sql);
      await client.query('INSERT INTO public.retro_schema_migrations(version,name,checksum) VALUES ($1,$2,$3)',
        [migration.version, migration.name, migration.checksum]);
      applied.push(migration.version);
    }
    return { applied, total: migrations.length };
  });
}
