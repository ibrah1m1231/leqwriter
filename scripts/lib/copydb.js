// Copy the live-site tables (users + attempts) from one Postgres database to another.
// Used by scripts/copy-db.js, the no-install alternative to pg_dump/pg_restore for the Render → Neon move.
//
// Safety properties (tested in test/copydb.test.js):
// - Dry run unless `write: true`: no INSERT/CREATE is ever sent in a dry run.
// - The source is only ever read.
// - Idempotent and resumable: rows are inserted with ON CONFLICT (id) DO NOTHING in small transactions,
//   so re-running after an interruption copies only what is missing and never duplicates or overwrites.
// - Refuses to write if a source user's email already belongs to a different id in the target.
// - Output is counts only: no emails, names, password hashes, essays or connection strings.

export const MAIN_SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS attempts (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS attempts_user_idx ON attempts(user_id, created_at DESC);
`;

const TABLES = ['users', 'attempts'];

async function tableExists(db, name) {
  const { rows } = await db.query(
    "SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = $1", [name]);
  return rows[0].n > 0;
}

async function count(db, table) {
  const { rows } = await db.query(`SELECT count(*)::int AS n FROM ${table}`);
  return rows[0].n;
}

// How many of these ids already exist in the target table.
async function countExisting(db, table, ids) {
  if (!ids.length) return 0;
  const { rows } = await db.query(`SELECT count(*)::int AS n FROM ${table} WHERE id = ANY($1::uuid[])`, [ids]);
  return rows[0].n;
}

// Reads the source in id order, one page at a time (keyset pagination: stable even if rows are added).
async function* pages(db, table, columns, batchSize) {
  let after = null;
  for (;;) {
    const { rows } = after
      ? await db.query(`SELECT ${columns} FROM ${table} WHERE id > $1 ORDER BY id LIMIT ${batchSize}`, [after])
      : await db.query(`SELECT ${columns} FROM ${table} ORDER BY id LIMIT ${batchSize}`);
    if (!rows.length) return;
    yield rows;
    after = rows[rows.length - 1].id;
    if (rows.length < batchSize) return;
  }
}

const json = (v) => (typeof v === 'string' ? v : JSON.stringify(v));
const iso = (v) => (v instanceof Date ? v.toISOString() : v);

/**
 * @param {object} o
 * @param {{query: Function, tx: Function}} o.source  read only
 * @param {{query: Function, tx: Function, exec: Function}} o.target
 * @param {boolean} [o.write=false]  without it, nothing is written anywhere
 * @param {number} [o.batchSize=200]
 * @param {(line: string) => void} [o.log]
 * @returns {Promise<object>} a counts-only report
 */
export async function copyDatabase({ source, target, write = false, batchSize = 200, log = () => {} }) {
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 5000) throw new Error('batchSize must be 1–5000');
  const report = { mode: write ? 'write' : 'dry-run', source: {}, target: { before: {}, after: {} }, copied: {}, alreadyPresent: {}, problems: [] };

  for (const t of TABLES) {
    if (!(await tableExists(source, t))) throw new Error(`source has no "${t}" table; is this the FRQ Studio database?`);
    report.source[t] = await count(source, t);
  }
  const targetHasTables = (await tableExists(target, 'users')) && (await tableExists(target, 'attempts'));
  for (const t of TABLES) report.target.before[t] = targetHasTables ? await count(target, t) : 0;
  log(`source: ${report.source.users} users, ${report.source.attempts} attempts`);
  log(`target: ${targetHasTables ? `${report.target.before.users} users, ${report.target.before.attempts} attempts` : 'no tables yet'}`);

  // Email clashes: same email, different id. Copying would silently skip that user and orphan their attempts.
  let clashes = 0;
  let orphanAttempts = 0;
  if (targetHasTables) {
    for await (const rows of pages(source, 'users', 'id, email', batchSize)) {
      const { rows: hit } = await target.query(
        `SELECT count(*)::int AS n FROM users t JOIN unnest($1::uuid[], $2::text[]) AS s(id, email)
           ON lower(t.email) = lower(s.email) AND t.id <> s.id`,
        [rows.map((r) => r.id), rows.map((r) => r.email)]);
      clashes += hit[0].n;
    }
  }
  {
    const { rows } = await source.query('SELECT count(*)::int AS n FROM attempts a LEFT JOIN users u ON u.id = a.user_id WHERE u.id IS NULL');
    orphanAttempts = rows[0].n;
  }
  if (clashes) report.problems.push(`${clashes} source user(s) have an email that belongs to a different account in the target`);
  if (orphanAttempts) report.problems.push(`${orphanAttempts} source attempt(s) point at a missing user`);

  // What a copy would add (and, in write mode, add it).
  for (const t of TABLES) { report.copied[t] = 0; report.alreadyPresent[t] = 0; }
  if (write && report.problems.length) {
    report.refused = true;
    log('refusing to write: fix the problems above first (nothing was written)');
    return report;
  }
  if (write && !targetHasTables) { await target.exec(MAIN_SCHEMA); log('target: created users and attempts tables'); }

  const plan = {
    users: { cols: 'id, email, name, password_hash, created_at', insert: 'INSERT INTO users (id, email, name, password_hash, created_at) SELECT * FROM unnest($1::uuid[], $2::text[], $3::text[], $4::text[], $5::timestamptz[]) ON CONFLICT (id) DO NOTHING',
      params: (rows) => [rows.map((r) => r.id), rows.map((r) => r.email), rows.map((r) => r.name), rows.map((r) => r.password_hash), rows.map((r) => iso(r.created_at))] },
    attempts: { cols: 'id, user_id, data, created_at', insert: 'INSERT INTO attempts (id, user_id, data, created_at) SELECT * FROM unnest($1::uuid[], $2::uuid[], $3::jsonb[], $4::timestamptz[]) ON CONFLICT (id) DO NOTHING',
      params: (rows) => [rows.map((r) => r.id), rows.map((r) => r.user_id), rows.map((r) => json(r.data)), rows.map((r) => iso(r.created_at))] },
  };
  for (const t of TABLES) {
    for await (const rows of pages(source, t, plan[t].cols, batchSize)) {
      const present = targetHasTables || write ? await countExisting(target, t, rows.map((r) => r.id)) : 0;
      report.alreadyPresent[t] += present;
      if (!write) { report.copied[t] += rows.length - present; continue; }
      const res = await target.tx((q) => q.query(plan[t].insert, plan[t].params(rows)));
      report.copied[t] += res.rowCount ?? res.affectedRows ?? 0;
    }
    log(`${t}: ${write ? 'copied' : 'would copy'} ${report.copied[t]}, already in target ${report.alreadyPresent[t]}`);
  }

  // Verification: every source id is now in the target (write mode), counts only.
  if (write) {
    for (const t of TABLES) {
      report.target.after[t] = await count(target, t);
      let missing = 0;
      for await (const rows of pages(source, t, 'id', batchSize)) missing += rows.length - (await countExisting(target, t, rows.map((r) => r.id)));
      report[`missing_${t}`] = missing;
    }
    report.verified = report.missing_users === 0 && report.missing_attempts === 0;
    log(`verify: target now ${report.target.after.users} users, ${report.target.after.attempts} attempts; missing from target: ${report.missing_users} users, ${report.missing_attempts} attempts → ${report.verified ? 'OK' : 'NOT OK'}`);
  }
  return report;
}

// Removes connection strings and their parts (user, password, host) from any text before it is printed.
export function redact(text, urls = []) {
  let out = String(text ?? '').replace(/postgres(?:ql)?:\/\/\S+/gi, '<connection string hidden>');
  for (const u of urls) {
    if (!u) continue;
    out = out.split(u).join('<connection string hidden>');
    try {
      const p = new URL(u);
      for (const part of [p.password && decodeURIComponent(p.password), p.password, p.username, p.hostname]) {
        if (part && part.length >= 3) out = out.split(part).join('<hidden>');
      }
    } catch { /* not a URL: the whole string was already removed above */ }
  }
  return out;
}
