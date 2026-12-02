// Storage: Postgres when DATABASE_URL is set (recommended on Render), otherwise a local JSON file.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DATABASE_URL = process.env.DATABASE_URL;

function newId() { return crypto.randomUUID(); }

// ---------------------------------------------------------------------------
// Postgres
// ---------------------------------------------------------------------------
async function createPgStore() {
  const { default: pg } = await import('pg');
  // Render's *internal* URLs use a dot-less hostname (e.g. dpg-xxxx-a) and don't need SSL;
  // external URLs (Render external, Neon, Supabase…) do. Override with PGSSL=on|off.
  const host = new URL(DATABASE_URL).hostname;
  const needsSsl = process.env.PGSSL ? process.env.PGSSL === 'on' : host.includes('.') && !/^(localhost|127\.0\.0\.1)$/.test(host);
  const pool = new pg.Pool({
    connectionString: DATABASE_URL,
    ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
    max: 5,
  });
  await pool.query(`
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
  `);
  const rowUser = (r) => r && { id: r.id, email: r.email, name: r.name, passwordHash: r.password_hash, createdAt: r.created_at };
  return {
    kind: 'postgres',
    async createUser({ email, name, passwordHash }) {
      const id = newId();
      const { rows } = await pool.query(
        'INSERT INTO users (id, email, name, password_hash) VALUES ($1,$2,$3,$4) RETURNING *', [id, email, name, passwordHash]);
      return rowUser(rows[0]);
    },
    async getUserByEmail(email) {
      const { rows } = await pool.query('SELECT * FROM users WHERE email = $1', [email]);
      return rowUser(rows[0]);
    },
    async getUserById(id) {
      const { rows } = await pool.query('SELECT * FROM users WHERE id = $1', [id]);
      return rowUser(rows[0]);
    },
    async addAttempt(userId, data) {
      const id = data.id && /^[0-9a-f-]{36}$/i.test(data.id) ? data.id : newId();
      const createdAt = data.createdAt || new Date().toISOString();
      const record = { ...data, id, createdAt };
      await pool.query('INSERT INTO attempts (id, user_id, data, created_at) VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO NOTHING',
        [id, userId, record, createdAt]);
      return record;
    },
    async listAttempts(userId) {
      const { rows } = await pool.query('SELECT data FROM attempts WHERE user_id = $1 ORDER BY created_at DESC LIMIT 500', [userId]);
      return rows.map((r) => r.data);
    },
    async getAttempt(userId, id) {
      const { rows } = await pool.query('SELECT data FROM attempts WHERE user_id = $1 AND id = $2', [userId, id]);
      return rows[0]?.data || null;
    },
    async deleteAttempt(userId, id) {
      await pool.query('DELETE FROM attempts WHERE user_id = $1 AND id = $2', [userId, id]);
    },
    async updateAttempt(userId, id, data) {
      await pool.query('UPDATE attempts SET data = $3 WHERE user_id = $1 AND id = $2', [userId, id, data]);
    },
  };
}

// ---------------------------------------------------------------------------
// JSON file (ephemeral on Render's free tier — fine for local dev)
// ---------------------------------------------------------------------------
function createFileStore() {
  const file = process.env.DATA_FILE || path.resolve('data/db.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let db = { users: [], attempts: [] };
  try { db = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* new file */ }
  let writing = Promise.resolve();
  const save = () => {
    writing = writing.then(() => fs.promises.writeFile(file, JSON.stringify(db))).catch((e) => console.error('db write failed', e));
    return writing;
  };
  return {
    kind: 'file',
    async createUser({ email, name, passwordHash }) {
      if (db.users.some((u) => u.email === email)) { const e = new Error('duplicate'); e.code = '23505'; throw e; }
      const user = { id: newId(), email, name, passwordHash, createdAt: new Date().toISOString() };
      db.users.push(user); await save(); return user;
    },
    async getUserByEmail(email) { return db.users.find((u) => u.email === email) || null; },
    async getUserById(id) { return db.users.find((u) => u.id === id) || null; },
    async addAttempt(userId, data) {
      const id = data.id || newId();
      if (db.attempts.some((a) => a.id === id)) return db.attempts.find((a) => a.id === id).data;
      const record = { ...data, id, createdAt: data.createdAt || new Date().toISOString() };
      db.attempts.push({ id, userId, data: record }); await save(); return record;
    },
    async listAttempts(userId) {
      return db.attempts.filter((a) => a.userId === userId).map((a) => a.data)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    async getAttempt(userId, id) { return db.attempts.find((a) => a.userId === userId && a.id === id)?.data || null; },
    async deleteAttempt(userId, id) { db.attempts = db.attempts.filter((a) => !(a.userId === userId && a.id === id)); await save(); },
    async updateAttempt(userId, id, data) {
      const row = db.attempts.find((a) => a.userId === userId && a.id === id);
      if (row) { row.data = data; await save(); }
    },
  };
}

export async function createStore() {
  if (DATABASE_URL) return createPgStore();
  console.warn('[db] DATABASE_URL not set — using local JSON file storage. On Render this resets on every deploy/restart.');
  return createFileStore();
}
