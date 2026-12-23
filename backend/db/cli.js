import { createPool } from './connection.js';
import { migrate } from './migrate.js';

let pool;
try {
  if (process.argv.length !== 2) throw new Error('Usage: node db/cli.js');
  // No DB migrations from the legacy web server or production startup.
  pool = createPool();
  const result = await migrate(pool);
  console.log(`RETRO PORTAL · Schema migration | PASS | applied ${result.applied.length} | total ${result.total}`);
} catch (error) {
  console.error(`RETRO PORTAL · Schema migration | FAIL | ${error.code || error.name}`);
  process.exitCode = 1;
} finally { await pool?.end(); }
