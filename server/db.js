// Database connection: real Postgres when DATABASE_URL is set (Render, Neon, Supabase…),
// otherwise embedded Postgres (PGlite) stored in ./data/pglite — same SQL everywhere, no setup for local dev.
// Pass { memory: true } for an in-memory database (tests), or { schema } to confine a real Postgres
// connection to one schema (the tests do this when TEST_DATABASE_URL is set).
import fs from 'node:fs';
import path from 'node:path';

export async function createDb({ url = process.env.DATABASE_URL, memory = false, schema } = {}) {
  if (url && !memory) return createPgDb(url, schema);
  return createPgliteDb(memory);
}

async function createPgDb(url, schema) {
  const { default: pg } = await import('pg');
  // Render's *internal* URLs use a dot-less hostname (e.g. dpg-xxxx-a) and don't need SSL;
  // external URLs (Render external, Neon, Supabase…) do. Override with PGSSL=on|off.
  const host = new URL(url).hostname;
  const needsSsl = process.env.PGSSL ? process.env.PGSSL === 'on' : host.includes('.') && !/^(localhost|127\.0\.0\.1)$/.test(host);
  const pool = new pg.Pool({
    connectionString: url, ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
    max: Number(process.env.PG_POOL_MAX || 5),
    connectionTimeoutMillis: 15_000, // serverless Postgres (Neon) can take a few seconds to wake up
    idleTimeoutMillis: 30_000,
  });
  // Without this listener, an idle connection dropped by the server (Neon suspends idle databases,
  // providers restart for maintenance) would crash the whole process. The pool just reconnects.
  pool.on('error', (e) => console.warn('[db] idle connection closed:', e.message));
  if (schema) {
    if (!/^[a-z_][a-z0-9_]{0,62}$/.test(schema)) throw new Error('invalid schema name');
    pool.on('connect', (client) => { client.query(`SET search_path TO ${schema}`).catch(() => {}); });
  }
  // COUNT(*) etc. come back as bigint; small counts are safe as JS numbers.
  pg.types.setTypeParser(20, (v) => Number(v));
  pg.types.setTypeParser(1700, (v) => Number(v));
  return {
    kind: 'postgres',
    query: (sql, params) => pool.query(sql, params),
    exec: (sql) => pool.query(sql),
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const out = await fn({ query: (sql, params) => client.query(sql, params) });
        await client.query('COMMIT');
        return out;
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

async function createPgliteDb(memory) {
  let PGlite;
  try {
    ({ PGlite } = await import('@electric-sql/pglite'));
  } catch {
    throw new Error('DATABASE_URL is not set and @electric-sql/pglite is not installed. Run `npm install` or set DATABASE_URL.');
  }
  let dir;
  if (!memory) {
    dir = process.env.PGLITE_DIR || path.resolve('data/pglite');
    fs.mkdirSync(dir, { recursive: true });
    console.warn(`[db] DATABASE_URL not set — using embedded Postgres in ${dir}. Fine for local dev; use real Postgres in production.`);
  }
  const db = memory ? new PGlite() : new PGlite(dir);
  await db.waitReady;
  // PGlite runs on a single connection and queues other queries while a transaction is open,
  // which gives the same isolation the app relies on from row locks in real Postgres.
  return {
    kind: memory ? 'memory' : 'pglite',
    query: (sql, params) => db.query(sql, params),
    exec: (sql) => db.exec(sql),
    tx: (fn) => db.transaction((t) => fn({ query: (sql, params) => t.query(sql, params) })),
    close: () => db.close(),
  };
}
