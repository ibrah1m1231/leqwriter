// scripts/copy-db.js: dry run writes nothing, --write copies and verifies, re-runs are safe, clashes refuse,
// output never contains user data or connection strings. In-memory databases with synthetic rows only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createDb } from '../server/db.js';
import { migrate } from '../server/migrate.js';
import { copyDatabase, redact, MAIN_SCHEMA } from '../scripts/lib/copydb.js';

const SECRET_HASH = 'scrypt$synthetic-hash-should-never-print';

async function liveShapedDb({ users = 12, attemptsPer = 3 } = {}) {
  const db = await createDb({ memory: true });
  await db.exec(MAIN_SCHEMA);
  const ids = [];
  for (let i = 0; i < users; i++) {
    const id = crypto.randomUUID();
    ids.push(id);
    await db.query('INSERT INTO users (id, email, name, password_hash, created_at) VALUES ($1,$2,$3,$4,$5)',
      [id, `synthetic${i}@example.com`, `Synthetic ${i}`, SECRET_HASH, new Date(Date.UTC(2026, 10, 1 + i))]);
    for (let j = 0; j < attemptsPer; j++) {
      await db.query('INSERT INTO attempts (id, user_id, data, created_at) VALUES ($1,$2,$3,$4)',
        [crypto.randomUUID(), id, JSON.stringify({ essay: `synthetic essay ${i}-${j}`, grade: { score: j, maxScore: 6 } }), new Date(Date.UTC(2026, 11, 1, i, j))]);
    }
  }
  return { db, ids };
}

const snapshot = async (db) => ({
  users: (await db.query('SELECT id, email, name, password_hash, created_at FROM users ORDER BY id')).rows,
  attempts: (await db.query('SELECT id, user_id, data, created_at FROM attempts ORDER BY id')).rows,
});

test('dry run reports counts and writes nothing to either database', async () => {
  const { db: source } = await liveShapedDb();
  const target = await createDb({ memory: true });
  const before = await snapshot(source);
  const lines = [];
  const r = await copyDatabase({ source, target, batchSize: 5, log: (l) => lines.push(l) });
  assert.equal(r.mode, 'dry-run');
  assert.deepEqual(r.source, { users: 12, attempts: 36 });
  assert.deepEqual(r.copied, { users: 12, attempts: 36 }); // "would copy"
  const { rows } = await target.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public'");
  assert.equal(rows[0].n, 0, 'target still has no tables');
  assert.deepEqual(await snapshot(source), before, 'source unchanged');
  assert.ok(lines.some((l) => /would copy 12/.test(l)));
  await source.close(); await target.close();
});

test('--write copies everything exactly, verifies, and a second run copies nothing', async () => {
  const { db: source } = await liveShapedDb();
  const target = await createDb({ memory: true });
  const before = await snapshot(source);
  const r = await copyDatabase({ source, target, write: true, batchSize: 5 });
  assert.equal(r.verified, true);
  assert.deepEqual(r.copied, { users: 12, attempts: 36 });
  assert.deepEqual(await snapshot(target), before, 'target matches source row for row (ids, timestamps, JSON)');
  assert.deepEqual(await snapshot(source), before, 'source unchanged');

  const again = await copyDatabase({ source, target, write: true, batchSize: 5 });
  assert.deepEqual(again.copied, { users: 0, attempts: 0 });
  assert.deepEqual(again.alreadyPresent, { users: 12, attempts: 36 });
  assert.equal(again.verified, true);
  await source.close(); await target.close();
});

test('resumes after an interrupted copy without duplicates', async () => {
  const { db: source } = await liveShapedDb({ users: 10, attemptsPer: 2 });
  const target = await createDb({ memory: true });
  await target.exec(MAIN_SCHEMA);
  // Simulate a copy that stopped part-way: the first 4 users and 3 of their attempts are already there.
  const users = (await source.query('SELECT * FROM users ORDER BY id LIMIT 4')).rows;
  for (const u of users) await target.query('INSERT INTO users (id, email, name, password_hash, created_at) VALUES ($1,$2,$3,$4,$5)', [u.id, u.email, u.name, u.password_hash, u.created_at]);
  const atts = (await source.query('SELECT * FROM attempts WHERE user_id = ANY($1::uuid[]) ORDER BY id LIMIT 3', [users.map((u) => u.id)])).rows;
  for (const a of atts) await target.query('INSERT INTO attempts (id, user_id, data, created_at) VALUES ($1,$2,$3,$4)', [a.id, a.user_id, JSON.stringify(a.data), a.created_at]);

  const r = await copyDatabase({ source, target, write: true, batchSize: 3 });
  assert.deepEqual(r.copied, { users: 6, attempts: 17 });
  assert.deepEqual(r.alreadyPresent, { users: 4, attempts: 3 });
  assert.equal(r.verified, true);
  assert.deepEqual(r.target.after, { users: 10, attempts: 20 });
  await source.close(); await target.close();
});

test('copies into a target that already has the monetization schema; migrate() then backfills it', async () => {
  const { db: source } = await liveShapedDb({ users: 5, attemptsPer: 1 });
  const target = await createDb({ memory: true });
  await migrate(target);
  const r = await copyDatabase({ source, target, write: true });
  assert.equal(r.verified, true);
  await migrate(target);
  const { rows } = await target.query("SELECT count(*)::int AS n FROM users WHERE plan = 'free' AND referral_code IS NOT NULL AND email_canonical IS NOT NULL");
  assert.equal(rows[0].n, 5);
  await source.close(); await target.close();
});

test('refuses to write when an email already belongs to a different account in the target', async () => {
  const { db: source } = await liveShapedDb({ users: 3, attemptsPer: 1 });
  const target = await createDb({ memory: true });
  await target.exec(MAIN_SCHEMA);
  await target.query('INSERT INTO users (id, email, name, password_hash) VALUES ($1,$2,$3,$4)', [crypto.randomUUID(), 'Synthetic1@example.com', 'Other', 'x']);
  const r = await copyDatabase({ source, target, write: true });
  assert.equal(r.refused, true);
  assert.match(r.problems[0], /1 source user/);
  const { rows } = await target.query('SELECT count(*)::int AS n FROM users');
  assert.equal(rows[0].n, 1, 'nothing was written');
  await source.close(); await target.close();
});

test('report and log lines are counts only: no emails, names, hashes or essays', async () => {
  const { db: source } = await liveShapedDb({ users: 4, attemptsPer: 2 });
  const target = await createDb({ memory: true });
  const lines = [];
  const r = await copyDatabase({ source, target, write: true, log: (l) => lines.push(l) });
  const out = JSON.stringify(r) + lines.join('\n');
  for (const bad of ['@example.com', 'Synthetic', SECRET_HASH, 'synthetic essay']) assert.ok(!out.includes(bad), `output must not contain ${bad}`);
  await source.close(); await target.close();
});

test('redact() hides connection strings and their user, password and host', () => {
  const url = 'postgresql://frq_user:s3cretPassw0rd@dpg-abc123.oregon-postgres.example.com/frq_db';
  const msg = `connect failed for frq_user at dpg-abc123.oregon-postgres.example.com using ${url} (password s3cretPassw0rd)`;
  const out = redact(msg, [url]);
  for (const bad of ['s3cretPassw0rd', 'frq_user', 'dpg-abc123', 'postgresql://']) assert.ok(!out.includes(bad), `${bad} leaked: ${out}`);
});

test('the CLI refuses without both URLs, on the same database, or on unknown flags, and never echoes the URLs', () => {
  const script = fileURLToPath(new URL('../scripts/copy-db.js', import.meta.url));
  const run = (env, args = []) => spawnSync(process.execPath, [script, ...args], {
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...env }, encoding: 'utf8', timeout: 20000,
  });
  const fake = 'postgresql://u_fake:pw_fake_123@host-fake.example.com/db_fake';

  let r = run({});
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Set SOURCE_DATABASE_URL and TARGET_DATABASE_URL/);

  r = run({ SOURCE_DATABASE_URL: fake, TARGET_DATABASE_URL: fake.replace('u_fake:pw_fake_123', 'other:pw2') });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /same database/);

  r = run({ SOURCE_DATABASE_URL: fake, TARGET_DATABASE_URL: 'postgresql://x:y@other-host.example.com/db' }, ['--force']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Unknown option/);

  for (const out of [r.stdout, r.stderr]) for (const bad of ['pw_fake_123', 'u_fake', 'host-fake', 'other-host']) assert.ok(!out.includes(bad));
});
