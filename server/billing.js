// Applies provider-neutral billing events to accounts. Idempotent: each webhook event id is applied once.
import crypto from 'node:crypto';
import { config } from './config.js';
import { recordEvent } from './events.js';
import { isUuid } from './util.js';

async function findUser(q, { userId, email }) {
  if (userId && isUuid(userId)) {
    const { rows } = await q.query('SELECT * FROM users WHERE id = $1', [userId]);
    if (rows[0]) return rows[0];
  }
  if (email) {
    const { rows } = await q.query('SELECT * FROM users WHERE email = $1', [String(email).trim().toLowerCase()]);
    if (rows[0]) return rows[0];
  }
  return null;
}

async function upgrade(q, userId, { provider, customerId = null }) {
  await q.query(
    // A new Pass starts a new season-cap window; re-activating a Pass that is still active (a repeat webhook,
    // an admin re-grant) keeps the existing window, so it can't be used to reset the season cap.
    `UPDATE users SET plan = 'pass', plan_expires_at = $2, payment_provider = COALESCE($3, payment_provider),
       pass_started_at = CASE WHEN plan = 'pass' AND plan_expires_at > now() AND pass_started_at IS NOT NULL
                              THEN pass_started_at ELSE now() END,
       payment_customer_id = COALESCE($4, payment_customer_id) WHERE id = $1`,
    [userId, config.passExpiresAt, provider, customerId],
  );
}

// Downgrade unless another payment still entitles the user.
async function downgradeIfNoActivePayment(q, userId) {
  const { rows } = await q.query(`SELECT 1 FROM payments WHERE user_id = $1 AND status IN ('paid', 'partially_refunded') LIMIT 1`, [userId]);
  if (rows.length) return false;
  await q.query(`UPDATE users SET plan = 'free', plan_expires_at = NULL WHERE id = $1`, [userId]);
  return true;
}

/**
 * @returns {{ duplicate?: boolean, outcome: string, userId?: string, events: object[] }}
 */
export async function applyBillingEvent(db, provider, eventId, evt) {
  const result = await db.tx(async (q) => {
    const ins = await q.query(
      `INSERT INTO processed_webhooks (event_id, provider, type, outcome) VALUES ($1, $2, $3, 'processing')
       ON CONFLICT (event_id) DO NOTHING RETURNING event_id`,
      [`${provider}:${eventId}`, provider, evt?.providerType || null],
    );
    if (!ins.rows.length) return { duplicate: true, outcome: 'duplicate', events: [] };
    const done = async (outcome, extra = {}) => {
      await q.query('UPDATE processed_webhooks SET outcome = $2 WHERE event_id = $1', [`${provider}:${eventId}`, outcome]);
      return { outcome, events: [], ...extra };
    };
    if (!evt) return done('ignored');

    const user = await findUser(q, evt);
    if (!user) {
      console.error(`[billing] ${provider} ${evt.kind} for order ${evt.orderId}: no matching user (email ${evt.email ? 'present' : 'missing'})`);
      return done('unmatched_user');
    }
    const events = [];

    if (evt.kind === 'purchase') {
      const { rows } = await q.query(
        `INSERT INTO payments (id, user_id, provider, provider_order_id, status, amount_cents, currency, meta)
         VALUES ($1, $2, $3, $4, 'paid', $5, $6, $7) ON CONFLICT (provider, provider_order_id) DO NOTHING RETURNING id`,
        [crypto.randomUUID(), user.id, provider, evt.orderId, evt.amountCents || 0, evt.currency || 'usd', JSON.stringify({ customerId: evt.customerId })],
      );
      if (!rows.length) {
        // Same order seen before (e.g. a refund arrived first). Never re-grant a refunded order.
        const { rows: ex } = await q.query('SELECT status FROM payments WHERE provider = $1 AND provider_order_id = $2', [provider, evt.orderId]);
        if (ex[0] && ex[0].status !== 'paid') return done(`skipped_${ex[0].status}`, { userId: user.id });
      }
      await upgrade(q, user.id, { provider, customerId: evt.customerId });
      events.push({ userId: user.id, type: 'purchase_completed', meta: { provider, orderId: evt.orderId, amountCents: evt.amountCents, currency: evt.currency } });
      return { ...(await done('upgraded', { userId: user.id })), events };
    }

    if (evt.kind === 'refund' || evt.kind === 'partial_refund') {
      const status = evt.kind === 'refund' ? 'refunded' : 'partially_refunded';
      const upd = await q.query(
        `UPDATE payments SET status = $3, refunded_cents = $4, refunded_at = now() WHERE provider = $1 AND provider_order_id = $2 RETURNING id`,
        [provider, evt.orderId, status, evt.refundedCents || 0],
      );
      if (!upd.rows.length) {
        await q.query(
          `INSERT INTO payments (id, user_id, provider, provider_order_id, status, refunded_cents, refunded_at)
           VALUES ($1, $2, $3, $4, $5, $6, now()) ON CONFLICT (provider, provider_order_id) DO NOTHING`,
          [crypto.randomUUID(), user.id, provider, evt.orderId, status, evt.refundedCents || 0],
        );
      }
      events.push({ userId: user.id, type: 'refund', meta: { provider, orderId: evt.orderId, refundedCents: evt.refundedCents, partial: status !== 'refunded' } });
      // Partial refunds (goodwill credits) keep access; full refunds remove it.
      if (status === 'refunded' && (await downgradeIfNoActivePayment(q, user.id))) {
        events.push({ userId: user.id, type: 'pass_revoked', meta: { reason: 'refund', orderId: evt.orderId } });
        return { ...(await done('refunded_downgraded', { userId: user.id })), events };
      }
      return { ...(await done(status, { userId: user.id })), events };
    }

    if (evt.kind === 'revoke') {
      await q.query(`UPDATE payments SET status = 'revoked' WHERE user_id = $1 AND provider = $2 AND status = 'paid'`, [user.id, provider]);
      if (await downgradeIfNoActivePayment(q, user.id)) events.push({ userId: user.id, type: 'pass_revoked', meta: { reason: evt.providerType } });
      return { ...(await done('revoked', { userId: user.id })), events };
    }
    return done('ignored_kind');
  });
  for (const e of result.events) await recordEvent(db, e);
  return result;
}

/** Manual grant (admin dashboard / CLI). amountCents > 0 records an off-platform sale for revenue stats. */
export async function grantPass(db, userId, { amountCents = 0, note = '', by = 'admin' } = {}) {
  await db.tx(async (q) => {
    await q.query(
      `INSERT INTO payments (id, user_id, provider, provider_order_id, status, amount_cents, meta)
       VALUES ($1, $2, 'manual', $3, 'paid', $4, $5)`,
      [crypto.randomUUID(), userId, `manual-${crypto.randomUUID()}`, Math.max(0, Math.round(amountCents)), JSON.stringify({ note: String(note).slice(0, 200), by })],
    );
    await upgrade(q, userId, { provider: 'manual' });
  });
  await recordEvent(db, { userId, type: 'pass_granted', meta: { by, amountCents, note: String(note).slice(0, 200) } });
}

/** Manual revoke. Marks manual grants revoked; Polar orders keep their status (refund those in Polar). */
export async function revokePass(db, userId, { by = 'admin', reason = '' } = {}) {
  await db.tx(async (q) => {
    await q.query(`UPDATE payments SET status = 'revoked' WHERE user_id = $1 AND provider = 'manual' AND status = 'paid'`, [userId]);
    await q.query(`UPDATE users SET plan = 'free', plan_expires_at = NULL WHERE id = $1`, [userId]);
  });
  await recordEvent(db, { userId, type: 'pass_revoked', meta: { by, reason: String(reason).slice(0, 200) } });
}
