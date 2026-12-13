// Shared helpers for the npm CLI scripts. They use the same database as the server:
// DATABASE_URL when set, otherwise the local embedded database in ./data/pglite.
import '../server/env.js';
import { createDb } from '../server/db.js';
import { migrate } from '../server/migrate.js';

export async function openDb() {
  const db = await createDb();
  await migrate(db);
  return db;
}

export async function findUserByEmail(db, email) {
  const { rows } = await db.query('SELECT id, email, plan, plan_expires_at, is_admin FROM users WHERE email = $1', [String(email || '').trim().toLowerCase()]);
  return rows[0] || null;
}

export function args(argv = process.argv.slice(2)) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=');
      if (v !== undefined) out[k] = v;
      else if (argv[i + 1] && !argv[i + 1].startsWith('--')) out[k] = argv[++i];
      else out[k] = true;
    } else out._.push(a);
  }
  return out;
}

export function fail(msg) {
  console.error(msg);
  process.exit(1);
}
