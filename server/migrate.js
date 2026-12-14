// Idempotent schema migration + backfill. Safe to run any number of times (it runs on every server start,
// and via `npm run migrate`). It only ADDs tables/columns/indexes and never drops or rewrites existing data.
import crypto from 'node:crypto';
import { canonicalEmail } from './util.js';

const SCHEMA = `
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

-- Plan, admin, referral and account-state fields (existing users default to the free plan)
ALTER TABLE users ADD COLUMN IF NOT EXISTS plan TEXT NOT NULL DEFAULT 'free';
ALTER TABLE users ADD COLUMN IF NOT EXISTS plan_expires_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS payment_customer_id TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS payment_provider TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_admin BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS bonus_credits INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS referral_code TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS referred_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS referral_rewarded_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS usage_reset_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS pass_started_at TIMESTAMPTZ; -- start of the season-cap window
ALTER TABLE users ADD COLUMN IF NOT EXISTS disabled_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_active_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_canonical TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS users_referral_code_idx ON users(referral_code) WHERE referral_code IS NOT NULL;
CREATE INDEX IF NOT EXISTS users_email_canonical_idx ON users(email_canonical);
CREATE INDEX IF NOT EXISTS users_referred_by_idx ON users(referred_by);
CREATE INDEX IF NOT EXISTS users_created_idx ON users(created_at);

-- Every AI call that costs money: gradings (metered against the plan) and prompt generations.
CREATE TABLE IF NOT EXISTS usage_ledger (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                 -- grade | generate
  status TEXT NOT NULL,               -- pending | ok | failed
  source TEXT NOT NULL,               -- free | pass | bonus | legacy | unmetered
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  section_id TEXT, course_id TEXT, variant_id TEXT, mode TEXT, timed BOOLEAN,
  attempt_id UUID,
  score INTEGER, max_score INTEGER,
  model TEXT,
  input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER, cache_write_tokens INTEGER,
  cost_usd DOUBLE PRECISION,
  duration_ms INTEGER,
  error TEXT
);
CREATE INDEX IF NOT EXISTS usage_user_idx ON usage_ledger(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS usage_kind_idx ON usage_ledger(kind, created_at);
CREATE INDEX IF NOT EXISTS usage_attempt_idx ON usage_ledger(attempt_id);
-- Hash of (user, question, normalized answer): blocks paying twice for the same answer (see server/submission.js)
ALTER TABLE usage_ledger ADD COLUMN IF NOT EXISTS fingerprint TEXT;
CREATE INDEX IF NOT EXISTS usage_fingerprint_idx ON usage_ledger(user_id, fingerprint);

-- Activity / funnel events. Recorded server-side; source='client' marks the few the browser reports.
CREATE TABLE IF NOT EXISTS events (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  source TEXT NOT NULL DEFAULT 'server',
  meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  dedupe_key TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS events_type_idx ON events(type, created_at);
CREATE INDEX IF NOT EXISTS events_user_idx ON events(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,              -- polar | manual
  provider_order_id TEXT NOT NULL,
  status TEXT NOT NULL,                -- paid | refunded | partially_refunded | revoked
  amount_cents INTEGER NOT NULL DEFAULT 0,
  refunded_cents INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'usd',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  refunded_at TIMESTAMPTZ,
  meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (provider, provider_order_id)
);
CREATE INDEX IF NOT EXISTS payments_user_idx ON payments(user_id, created_at DESC);

-- Webhook idempotency: one row per delivered event id
CREATE TABLE IF NOT EXISTS processed_webhooks (
  event_id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  type TEXT,
  outcome TEXT,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Who in the admin dashboard viewed or changed what. No FK so entries survive account deletion.
CREATE TABLE IF NOT EXISTS admin_audit (
  id BIGSERIAL PRIMARY KEY,
  admin_id UUID,
  admin_email TEXT,
  action TEXT NOT NULL,
  target_user_id UUID,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS admin_audit_target_idx ON admin_audit(target_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS admin_audit_created_idx ON admin_audit(created_at DESC);

CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

-- Password reset: bumping token_version logs out every existing session (JWTs carry it as "tv").
ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0;
-- Only a SHA-256 of each reset token is stored, so a database leak can't be used to reset passwords.
CREATE TABLE IF NOT EXISTS password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS password_resets_user_idx ON password_resets(user_id, created_at DESC);
`;

export const newReferralCode = () => crypto.randomBytes(6).toString('base64url').replace(/[-_]/g, 'x').slice(0, 8).toUpperCase();

export async function migrate(db, { log = () => {} } = {}) {
  await db.exec(SCHEMA);

  // Backfill per-user fields that need code (referral codes, canonical emails)
  const { rows: missing } = await db.query('SELECT id, email, referral_code, email_canonical FROM users WHERE referral_code IS NULL OR email_canonical IS NULL');
  for (const u of missing) {
    let done = false;
    for (let i = 0; i < 5 && !done; i++) {
      try {
        await db.query('UPDATE users SET referral_code = COALESCE(referral_code, $2), email_canonical = COALESCE(email_canonical, $3) WHERE id = $1',
          [u.id, newReferralCode(), canonicalEmail(u.email)]);
        done = true;
      } catch (e) { if (e.code !== '23505') throw e; }
    }
  }
  if (missing.length) log(`backfilled referral codes / canonical emails for ${missing.length} users`);

  // Backfill events and the usage ledger from existing data. Legacy gradings were done before metering
  // (in the visitor's browser, at no API cost), so they are recorded with source='legacy' and never count
  // toward anyone's free limit: existing users start go-live with all 3 free gradings.
  const r1 = await db.query(`INSERT INTO events (user_id, type, created_at, source, meta, dedupe_key)
    SELECT id, 'signup', created_at, 'backfill', '{}'::jsonb, 'signup:' || id FROM users
    ON CONFLICT (dedupe_key) DO NOTHING`);
  const r2 = await db.query(`INSERT INTO usage_ledger (id, user_id, kind, status, source, created_at, completed_at,
      section_id, course_id, variant_id, mode, timed, attempt_id, score, max_score, model)
    SELECT gen_random_uuid(), a.user_id, 'grade', 'ok', 'legacy', a.created_at, a.created_at,
      a.data->>'sectionId', a.data->>'courseId', a.data->>'variantId', a.data->>'mode',
      CASE WHEN a.data->>'timed' = 'false' THEN false ELSE true END, a.id,
      CASE WHEN a.data->'grade'->>'score' ~ '^[0-9]+$' THEN (a.data->'grade'->>'score')::int END,
      CASE WHEN a.data->'grade'->>'maxScore' ~ '^[0-9]+$' THEN (a.data->'grade'->>'maxScore')::int END,
      'legacy'
    FROM attempts a WHERE NOT EXISTS (SELECT 1 FROM usage_ledger l WHERE l.attempt_id = a.id)`);
  const r3 = await db.query(`INSERT INTO events (user_id, type, created_at, source, meta, dedupe_key)
    SELECT a.user_id, 'grading_completed', a.created_at, 'backfill',
      jsonb_build_object('attemptId', a.id, 'sectionId', a.data->>'sectionId', 'courseId', a.data->>'courseId', 'legacy', true),
      'legacy_grade:' || a.id
    FROM attempts a ON CONFLICT (dedupe_key) DO NOTHING`);
  const n = (r) => r.affectedRows ?? r.rowCount ?? 0;
  if (n(r1) || n(r2) || n(r3)) log(`backfill: ${n(r1)} signup events, ${n(r2)} legacy ledger rows, ${n(r3)} legacy grading events`);

  // Gradings interrupted by a crash/restart never finished: release them so they don't count.
  await db.query(`UPDATE usage_ledger SET status = 'failed', error = 'interrupted', completed_at = now()
    WHERE status = 'pending' AND created_at < now() - interval '15 minutes'`);
  await db.query("DELETE FROM password_resets WHERE expires_at < now() - interval '1 day'");
  // Passes granted before pass_started_at existed: start their season window at their first Pass grading (or now).
  await db.query(`UPDATE users u SET pass_started_at = COALESCE(
      (SELECT MIN(l.created_at) FROM usage_ledger l WHERE l.user_id = u.id AND l.kind = 'grade' AND l.source = 'pass'), now())
    WHERE u.plan = 'pass' AND u.pass_started_at IS NULL`);
  await db.query(`INSERT INTO app_meta (key, value) VALUES ('schema_version', '5')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
}
