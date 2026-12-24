import { createPool } from '../connection.js';
import { transaction } from '../connection.js';
const pool = createPool();
try {
  const snapshot = await transaction(pool, async c => {
    await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const result = {};
    for (const table of ['platforms','games','rom_assets','bios_assets','game_variants','variant_bios','artwork','daily_launch_counts','unmatched_launch_counts','legacy_import','catalog_order','catalog_runtime','file_operations']) {
      // Identifiers are fixed, not external input.
      const { rows } = await c.query(`SELECT to_jsonb(t) AS row FROM retro.${table} t ORDER BY to_jsonb(t)::text`);
      result[table] = rows.map(r=>r.row);
    }
    const { rows } = await c.query('SELECT version,name,checksum,applied_at FROM public.retro_schema_migrations ORDER BY version');
    result.migrations = rows;
    return result;
  });
  process.stdout.write(JSON.stringify(snapshot)+'\n');
} finally { await pool.end(); }
