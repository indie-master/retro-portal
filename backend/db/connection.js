import pg from 'pg';

export function createPool(env = process.env) {
  // No implicit localhost, default user/password or fallback to production.
  const host = env.RP_DB_HOST;
  const database = env.RP_DB_NAME;
  const user = env.RP_DB_USER;
  const password = env.RP_DB_PASSWORD;
  if (![host, database, user, password].every(value => typeof value === 'string' && value.length > 0)) {
    throw new Error('RP_DB_HOST, RP_DB_NAME, RP_DB_USER and RP_DB_PASSWORD are required');
  }
  const port = Number(env.RP_DB_PORT ?? '5432');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid RP_DB_PORT');
  // Staging uses a dedicated internal Docker network. Other hosts require verified TLS.
  const internal = env.RP_DB_INTERNAL_STAGING === '1';
  if (internal && host !== 'postgres') throw new Error('Internal staging requires host postgres');
  return new pg.Pool({
    host, port, database, user, password, ssl: internal ? false : { rejectUnauthorized: true },
    max: 4, connectionTimeoutMillis: 5000, idleTimeoutMillis: 10000,
    statement_timeout: 30000, lock_timeout: 10000, idle_in_transaction_session_timeout: 30000,
    application_name: 'retro-portal-schema'
  });
}

export async function transaction(pool, work) {
  const client = await pool.connect();
  let broken;
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try { await client.query('ROLLBACK'); }
    catch (rollbackError) { broken = rollbackError; }
    throw error;
  } finally { client.release(broken); }
}
