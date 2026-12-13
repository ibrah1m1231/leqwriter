// Activity events that power the admin timeline, funnel and active-user stats.
// Record them from the server wherever possible so the browser can't fake them.

export const EVENT_TYPES = new Set([
  'landing_view', 'seo_view', 'signup', 'login', 'active', 'generate', 'grading_completed', 'grading_failed',
  'paywall_shown', 'checkout_started', 'purchase_completed', 'refund', 'pass_granted', 'pass_revoked', 'pass_expired',
  'bonus_earned', 'bonus_spent', 'referral_signup', 'account_disabled', 'account_enabled', 'usage_reset',
  'account_deleted_self', 'password_reset_requested', 'password_reset_completed', 'demo_view', 'pricing_view',
  'grading_rejected',
]);

// The only types the browser may report itself (stored with source='client').
export const CLIENT_EVENT_TYPES = new Set(['paywall_shown', 'demo_view', 'pricing_view']);

export async function recordEvent(db, { userId = null, type, meta = {}, source = 'server', dedupeKey = null, at = null }) {
  if (!EVENT_TYPES.has(type)) throw new Error(`unknown event type ${type}`);
  try {
    await db.query(
      `INSERT INTO events (user_id, type, source, meta, dedupe_key, created_at)
       VALUES ($1, $2, $3, $4, $5, COALESCE($6::timestamptz, now())) ON CONFLICT (dedupe_key) DO NOTHING`,
      [userId, type, source, JSON.stringify(meta || {}), dedupeKey, at],
    );
  } catch (e) {
    // Analytics must never break the product.
    console.error('[events] failed to record', type, e.message);
  }
}

// "Active" heartbeat: at most one per user per UTC day (dedupe key), plus users.last_active_at.
const seen = new Map(); // userId -> 'YYYY-MM-DD' (in-memory throttle; the dedupe key is the real guard)
export async function touchActive(db, userId) {
  const day = new Date().toISOString().slice(0, 10);
  if (seen.get(userId) === day) return;
  seen.set(userId, day);
  if (seen.size > 50_000) seen.clear();
  try {
    await db.query('UPDATE users SET last_active_at = now() WHERE id = $1', [userId]);
    await recordEvent(db, { userId, type: 'active', dedupeKey: `active:${userId}:${day}` });
  } catch (e) { console.error('[events] touchActive', e.message); }
}

// Lightweight last_active_at refresh during a day (max once per 5 minutes per user).
const lastTouch = new Map();
export function noteActivity(db, userId) {
  const now = Date.now();
  if (now - (lastTouch.get(userId) || 0) < 5 * 60_000) return touchActive(db, userId);
  lastTouch.set(userId, now);
  if (lastTouch.size > 50_000) lastTouch.clear();
  db.query('UPDATE users SET last_active_at = now() WHERE id = $1', [userId]).catch(() => {});
  return touchActive(db, userId);
}
