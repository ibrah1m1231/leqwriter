// Private admin API. Every route verifies admin status server-side; anyone else gets a plain 404.
// Never selects password hashes. Every view of personal data and every change is written to admin_audit.
import express from 'express';
import { config } from './config.js';
import { recordEvent } from './events.js';
import { getUsage } from './usage.js';
import { grantPass, revokePass } from './billing.js';
import { safeEqual, isUuid, clampInt, sha } from './util.js';
import { deleteUserData } from './account.js';

const USER_COLS = `u.id, u.email, u.name, u.created_at, u.plan, u.plan_expires_at, u.bonus_credits, u.last_active_at, u.last_login_at,
  u.disabled_at, u.is_admin, u.referral_code, u.referred_by, u.referral_rewarded_at, u.usage_reset_at, u.payment_provider, u.payment_customer_id`;

const SORTS = {
  email: 'u.email', created_at: 'u.created_at', plan: 'eff_plan', plan_expires_at: 'u.plan_expires_at', gradings: 'gradings',
  bonus_credits: 'u.bonus_credits', last_active_at: 'u.last_active_at', referral_count: 'referral_count', cost: 'cost', name: 'u.name',
};

const dayParam = (s, fallback) => (/^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(Date.parse(s)) ? s : fallback);
const isoDay = (d) => d.toISOString().slice(0, 10);

export function adminRouter({ db }) {
  const r = express.Router();
  const notFound = (res) => res.status(404).json({ error: 'Not found' });

  r.use((req, res, next) => {
    if (!req.user?.is_admin) return notFound(res);
    if (config.adminSecret && !safeEqual(req.get('x-admin-secret') || '', config.adminSecret)) {
      return res.status(401).json({ error: 'Admin key required.', code: 'admin_secret' });
    }
    res.set('Cache-Control', 'no-store');
    next();
  });

  const audit = (req, action, targetUserId = null, details = {}) => db.query(
    'INSERT INTO admin_audit (admin_id, admin_email, action, target_user_id, details) VALUES ($1, $2, $3, $4, $5)',
    [req.user.id, req.user.email, action, targetUserId, JSON.stringify(details)],
  ).catch((e) => console.error('[admin] audit failed', e.message));

  const loadUser = async (id) => {
    if (!isUuid(id)) return null;
    const { rows } = await db.query(`SELECT ${USER_COLS} FROM users u WHERE u.id = $1`, [id]);
    return rows[0] || null;
  };

  r.get('/me', (req, res) => res.json({ email: req.user.email, secretRequired: Boolean(config.adminSecret) }));

  // ------------------------------------------------------------------ users
  function userQuery(qs, { paged }) {
    const where = [], params = [];
    const p = (v) => { params.push(v); return `$${params.length}`; };
    const q = String(qs.q || '').trim().slice(0, 100);
    if (q) where.push(`(u.email ILIKE ${p(`%${q}%`)} OR u.name ILIKE ${p(`%${q}%`)})`);
    if (qs.plan === 'pass') where.push(`u.plan = 'pass' AND u.plan_expires_at > now()`);
    if (qs.plan === 'free') where.push(`NOT (u.plan = 'pass' AND COALESCE(u.plan_expires_at > now(), false))`);
    if (qs.status === 'disabled') where.push('u.disabled_at IS NOT NULL');
    if (qs.status === 'admin') where.push('u.is_admin');
    const from = dayParam(qs.from, null), to = dayParam(qs.to, null);
    if (from) where.push(`u.created_at >= ${p(from)}::date`);
    if (to) where.push(`u.created_at < ${p(to)}::date + 1`);
    if (qs.active === '7d') where.push(`u.last_active_at > now() - interval '7 days'`);
    if (qs.active === '30d') where.push(`u.last_active_at > now() - interval '30 days'`);
    if (qs.active === 'inactive30') where.push(`(u.last_active_at IS NULL OR u.last_active_at < now() - interval '30 days')`);
    if (qs.active === 'never_graded') where.push('COALESCE(l.gradings, 0) = 0');
    const sort = SORTS[qs.sort] || 'u.created_at';
    const dir = qs.dir === 'asc' ? 'ASC' : 'DESC';
    const base = `FROM users u
      LEFT JOIN users r ON r.id = u.referred_by
      LEFT JOIN (SELECT user_id, COUNT(*) FILTER (WHERE kind = 'grade' AND status = 'ok')::int AS gradings, COALESCE(SUM(cost_usd), 0) AS cost
                 FROM usage_ledger GROUP BY user_id) l ON l.user_id = u.id
      LEFT JOIN (SELECT referred_by, COUNT(*)::int AS n FROM users WHERE referred_by IS NOT NULL GROUP BY referred_by) rc ON rc.referred_by = u.id
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;
    const select = `SELECT ${USER_COLS},
        CASE WHEN u.plan = 'pass' AND u.plan_expires_at > now() THEN 'pass' ELSE 'free' END AS eff_plan,
        r.email AS referred_by_email, COALESCE(rc.n, 0) AS referral_count,
        COALESCE(l.gradings, 0) AS gradings, COALESCE(l.cost, 0)::float AS cost
      ${base} ORDER BY ${sort} ${dir} NULLS LAST, u.id`;
    const pageSize = clampInt(qs.pageSize, 1, 200, 50);
    const page = clampInt(qs.page, 1, 100000, 1);
    return {
      list: paged ? `${select} LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}` : `${select} LIMIT 50000`,
      count: `SELECT COUNT(*)::int AS n ${base}`,
      params, page, pageSize,
    };
  }
  const rowOut = (u) => ({
    id: u.id, email: u.email, name: u.name, createdAt: u.created_at, plan: u.eff_plan, planExpiresAt: u.plan_expires_at,
    gradings: u.gradings, bonusCredits: u.bonus_credits, lastActiveAt: u.last_active_at, referredBy: u.referred_by_email,
    referralCount: u.referral_count, cost: Number(u.cost || 0), disabled: Boolean(u.disabled_at), isAdmin: u.is_admin,
  });

  r.get('/users', async (req, res) => {
    const q = userQuery(req.query, { paged: true });
    const [list, count] = await Promise.all([db.query(q.list, q.params), db.query(q.count, q.params)]);
    res.json({ users: list.rows.map(rowOut), total: count.rows[0].n, page: q.page, pageSize: q.pageSize });
  });

  r.get('/users.csv', async (req, res) => {
    const q = userQuery(req.query, { paged: false });
    const { rows } = await db.query(q.list, q.params);
    await audit(req, 'export_users_csv', null, { filters: req.query, rows: rows.length });
    const cell = (v) => {
      let s = v == null ? '' : v instanceof Date ? v.toISOString() : String(v);
      if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // block spreadsheet formula injection
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const head = ['email', 'name', 'signup_date', 'plan', 'plan_expires_at', 'gradings', 'bonus_credits', 'last_active', 'referred_by', 'referral_count', 'est_api_cost_usd', 'disabled'];
    const lines = rows.map(rowOut).map((u) => [u.email, u.name, u.createdAt, u.plan, u.planExpiresAt, u.gradings, u.bonusCredits, u.lastActiveAt, u.referredBy, u.referralCount, u.cost.toFixed(4), u.disabled].map(cell).join(','));
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="frq-users-${isoDay(new Date())}.csv"` });
    res.send([head.join(','), ...lines].join('\n'));
  });

  r.get('/users/:id', async (req, res) => {
    const u = await loadUser(req.params.id);
    if (!u) return notFound(res);
    const [usage, pays, refs, referrer, totals, auditRows] = await Promise.all([
      db.query('SELECT * FROM users WHERE id = $1', [u.id]).then((x) => getUsage(db, x.rows[0])),
      db.query('SELECT provider, provider_order_id, status, amount_cents, refunded_cents, currency, created_at, refunded_at, meta FROM payments WHERE user_id = $1 ORDER BY created_at DESC', [u.id]),
      db.query('SELECT id, email, created_at, referral_rewarded_at FROM users WHERE referred_by = $1 ORDER BY created_at DESC LIMIT 100', [u.id]),
      u.referred_by ? db.query('SELECT id, email FROM users WHERE id = $1', [u.referred_by]) : { rows: [] },
      db.query(`SELECT COUNT(*) FILTER (WHERE kind = 'grade' AND status = 'ok')::int AS gradings,
                  COUNT(*) FILTER (WHERE kind = 'grade' AND status = 'failed')::int AS failed,
                  COUNT(*) FILTER (WHERE kind = 'generate')::int AS generations,
                  COALESCE(SUM(cost_usd), 0)::float AS cost, COALESCE(SUM(input_tokens), 0)::int AS tin, COALESCE(SUM(output_tokens), 0)::int AS tout,
                  AVG(CASE WHEN kind = 'grade' AND status = 'ok' AND max_score > 0 THEN score::float / max_score END) AS avg_pct
                FROM usage_ledger WHERE user_id = $1`, [u.id]),
      db.query('SELECT admin_email, action, details, created_at FROM admin_audit WHERE target_user_id = $1 ORDER BY created_at DESC LIMIT 50', [u.id]),
    ]);
    await audit(req, 'view_user', u.id);
    res.json({
      user: {
        id: u.id, email: u.email, name: u.name, createdAt: u.created_at, plan: usage.plan, rawPlan: u.plan, planExpiresAt: u.plan_expires_at,
        bonusCredits: u.bonus_credits, lastActiveAt: u.last_active_at, lastLoginAt: u.last_login_at, disabled: Boolean(u.disabled_at), disabledAt: u.disabled_at,
        isAdmin: u.is_admin, referralCode: u.referral_code, usageResetAt: u.usage_reset_at, paymentProvider: u.payment_provider, paymentCustomerId: u.payment_customer_id,
      },
      usage,
      totals: totals.rows[0],
      payments: pays.rows,
      referral: { referredBy: referrer.rows[0] || null, rewardedAt: u.referral_rewarded_at, referred: refs.rows },
      adminActions: auditRows.rows,
    });
  });

  // Chronological "everything they've done": events + ledger (gradings/generations with tokens & cost) + payments + admin actions.
  r.get('/users/:id/timeline', async (req, res) => {
    const u = await loadUser(req.params.id);
    if (!u) return notFound(res);
    const [ev, led, pays, adm] = await Promise.all([
      db.query(`SELECT type, created_at, source, meta FROM events WHERE user_id = $1
                AND type NOT IN ('grading_completed', 'grading_failed', 'generate') ORDER BY created_at DESC LIMIT 1000`, [u.id]),
      db.query(`SELECT kind, status, source, created_at, section_id, course_id, variant_id, mode, timed, attempt_id, score, max_score, model,
                  input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, duration_ms, error,
                  EXISTS (SELECT 1 FROM attempts a WHERE a.id = usage_ledger.attempt_id) AS has_attempt
                FROM usage_ledger WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1000`, [u.id]),
      db.query('SELECT provider, provider_order_id, status, amount_cents, refunded_cents, created_at, refunded_at FROM payments WHERE user_id = $1', [u.id]),
      db.query('SELECT admin_email, action, details, created_at FROM admin_audit WHERE target_user_id = $1 AND action NOT LIKE $2 ORDER BY created_at DESC LIMIT 200', [u.id, 'view_%']),
    ]);
    const items = [
      ...ev.rows.map((e) => ({ at: e.created_at, kind: 'event', type: e.type, source: e.source, meta: e.meta })),
      ...led.rows.map((l) => ({
        at: l.created_at,
        kind: l.kind === 'grade' ? 'grading' : 'generate',
        type: l.kind === 'grade' ? `grading_${l.status}` : `generate_${l.status}`,
        meta: {
          source: l.source, sectionId: l.section_id, courseId: l.course_id, variantId: l.variant_id, mode: l.mode, timed: l.timed,
          score: l.score, maxScore: l.max_score, model: l.model, inputTokens: l.input_tokens, outputTokens: l.output_tokens,
          cacheReadTokens: l.cache_read_tokens, cacheWriteTokens: l.cache_write_tokens, costUsd: l.cost_usd, durationMs: l.duration_ms, error: l.error,
          attemptId: l.has_attempt ? l.attempt_id : null, attemptDeleted: Boolean(l.attempt_id && !l.has_attempt),
        },
      })),
      ...pays.rows.map((p) => ({ at: p.created_at, kind: 'payment', type: `payment_${p.status}`, meta: { provider: p.provider, orderId: p.provider_order_id, amountCents: p.amount_cents, refundedCents: p.refunded_cents, refundedAt: p.refunded_at } })),
      ...adm.rows.map((a) => ({ at: a.created_at, kind: 'admin', type: `admin_${a.action}`, meta: { by: a.admin_email, ...a.details } })),
    ].sort((a, b) => new Date(b.at) - new Date(a.at));
    res.json({ items: items.slice(0, 1500) });
  });

  // A user's submitted answer + AI feedback (support / debugging / quality only — every view is audited).
  r.get('/attempts/:id', async (req, res) => {
    if (!isUuid(req.params.id)) return notFound(res);
    const { rows } = await db.query('SELECT a.user_id, a.data, u.email FROM attempts a JOIN users u ON u.id = a.user_id WHERE a.id = $1', [req.params.id]);
    if (!rows[0]) return notFound(res);
    await audit(req, 'view_submission', rows[0].user_id, { attemptId: req.params.id });
    res.json({ attempt: rows[0].data, user: { id: rows[0].user_id, email: rows[0].email } });
  });

  // ------------------------------------------------------------------ actions
  r.post('/users/:id/actions', async (req, res) => {
    const u = await loadUser(req.params.id);
    if (!u) return notFound(res);
    const action = String(req.body.action || '');
    const amount = clampInt(req.body.amount, 1, 100, 0);
    const note = String(req.body.note || '').slice(0, 200);
    const by = req.user.email;
    switch (action) {
      case 'grant_pass':
        await grantPass(db, u.id, { amountCents: clampInt(req.body.amountCents, 0, 100000, 0), note, by });
        break;
      case 'revoke_pass':
        await revokePass(db, u.id, { by, reason: note });
        break;
      case 'add_bonus':
        if (!amount) return res.status(400).json({ error: 'Amount must be 1-100.' });
        await db.query('UPDATE users SET bonus_credits = bonus_credits + $2 WHERE id = $1', [u.id, amount]);
        await recordEvent(db, { userId: u.id, type: 'bonus_earned', meta: { amount, reason: 'admin', by } });
        break;
      case 'remove_bonus':
        if (!amount) return res.status(400).json({ error: 'Amount must be 1-100.' });
        await db.query('UPDATE users SET bonus_credits = GREATEST(0, bonus_credits - $2) WHERE id = $1', [u.id, amount]);
        break;
      case 'reset_usage':
        await db.query('UPDATE users SET usage_reset_at = now() WHERE id = $1', [u.id]);
        await recordEvent(db, { userId: u.id, type: 'usage_reset', meta: { by } });
        break;
      case 'disable':
        if (u.id === req.user.id) return res.status(400).json({ error: "You can't disable your own account." });
        await db.query('UPDATE users SET disabled_at = now() WHERE id = $1', [u.id]);
        await recordEvent(db, { userId: u.id, type: 'account_disabled', meta: { by } });
        break;
      case 'enable':
        await db.query('UPDATE users SET disabled_at = NULL WHERE id = $1', [u.id]);
        await recordEvent(db, { userId: u.id, type: 'account_enabled', meta: { by } });
        break;
      default:
        return res.status(400).json({ error: 'Unknown action.' });
    }
    await audit(req, action, u.id, { amount: amount || undefined, note: note || undefined });
    res.json({ ok: true });
  });

  // Permanent deletion of a user and all their data. Requires typing the user's email to confirm.
  r.delete('/users/:id', async (req, res) => {
    const u = await loadUser(req.params.id);
    if (!u) return notFound(res);
    if (u.id === req.user.id) return res.status(400).json({ error: "You can't delete your own admin account here." });
    if (String(req.body.confirmEmail || '').trim().toLowerCase() !== u.email) return res.status(400).json({ error: 'Type the user\'s email exactly to confirm.' });
    const { rows } = await db.query('SELECT COUNT(*)::int AS n FROM attempts WHERE user_id = $1', [u.id]);
    await deleteUserData(db, u.id);
    // Keep only a non-reversible fingerprint so the audit trail shows a deletion happened without keeping the email.
    await audit(req, 'delete_user', u.id, { emailSha256: sha(u.email).slice(0, 16), attemptsDeleted: rows[0].n, note: String(req.body.note || '').slice(0, 200) || undefined });
    res.json({ ok: true });
  });

  r.get('/audit', async (req, res) => {
    const page = clampInt(req.query.page, 1, 10000, 1);
    const { rows } = await db.query(
      `SELECT a.admin_email, a.action, a.target_user_id, u.email AS target_email, a.details, a.created_at
       FROM admin_audit a LEFT JOIN users u ON u.id = a.target_user_id ORDER BY a.created_at DESC LIMIT 100 OFFSET $1`, [(page - 1) * 100]);
    res.json({ items: rows, page });
  });

  // ------------------------------------------------------------------ stats
  r.get('/stats', async (req, res) => {
    const today = new Date();
    const to = dayParam(req.query.to, isoDay(today));
    const from = dayParam(req.query.from, isoDay(new Date(today.getTime() - 29 * 86400_000)));
    const R = [from, to]; // [$1::date, $2::date + 1)
    const inRange = (col) => `${col} >= $1::date AND ${col} < $2::date + 1`;
    const one = async (sql, params = R) => (await db.query(sql, params)).rows[0];
    const many = async (sql, params = R) => (await db.query(sql, params)).rows;

    const [
      totals, signupsByDay, active, plans, revenue, revenueByDay, revenueByWeek, gradings, bySubject, byType, dist,
      funnel, econ, topGradings, topCost, leads, inactive, recentSignups,
    ] = await Promise.all([
      one(`SELECT COUNT(*)::int AS users,
             COUNT(*) FILTER (WHERE created_at >= date_trunc('day', now()))::int AS today,
             COUNT(*) FILTER (WHERE created_at > now() - interval '7 days')::int AS d7,
             COUNT(*) FILTER (WHERE created_at > now() - interval '30 days')::int AS d30,
             COUNT(*) FILTER (WHERE ${inRange('created_at')})::int AS in_range
           FROM users`),
      many(`SELECT to_char(d, 'YYYY-MM-DD') AS day, COUNT(u.id)::int AS n
            FROM generate_series($1::date, $2::date, interval '1 day') d
            LEFT JOIN users u ON u.created_at >= d AND u.created_at < d + interval '1 day'
            GROUP BY d ORDER BY d`),
      one(`SELECT COUNT(DISTINCT user_id) FILTER (WHERE created_at > now() - interval '1 day')::int AS dau,
             COUNT(DISTINCT user_id) FILTER (WHERE created_at > now() - interval '7 days')::int AS wau,
             COUNT(DISTINCT user_id)::int AS mau
           FROM events WHERE user_id IS NOT NULL AND created_at > now() - interval '30 days' AND source <> 'backfill'`, []),
      one(`SELECT COUNT(*) FILTER (WHERE plan = 'pass' AND plan_expires_at > now())::int AS paid_now,
             (SELECT COUNT(DISTINCT user_id)::int FROM payments WHERE status IN ('paid', 'partially_refunded') AND provider <> 'manual' OR (provider = 'manual' AND status = 'paid' AND amount_cents > 0)) AS paying_customers,
             COUNT(*)::int AS users
           FROM users`, []),
      one(`SELECT COALESCE(SUM(amount_cents) FILTER (WHERE ${inRange('created_at')}), 0)::int AS gross_cents,
             COALESCE(SUM(refunded_cents) FILTER (WHERE refunded_at IS NOT NULL AND ${inRange('refunded_at')}), 0)::int AS refunded_cents,
             COUNT(*) FILTER (WHERE amount_cents > 0 AND ${inRange('created_at')})::int AS purchases,
             COUNT(*) FILTER (WHERE refunded_at IS NOT NULL AND ${inRange('refunded_at')})::int AS refunds,
             COALESCE(SUM(amount_cents - refunded_cents), 0)::int AS all_time_net_cents
           FROM payments`),
      many(`SELECT to_char(d, 'YYYY-MM-DD') AS day, COALESCE(SUM(p.amount_cents), 0)::int AS cents
            FROM generate_series($1::date, $2::date, interval '1 day') d
            LEFT JOIN payments p ON p.created_at >= d AND p.created_at < d + interval '1 day'
            GROUP BY d ORDER BY d`),
      many(`SELECT to_char(date_trunc('week', created_at), 'YYYY-MM-DD') AS week, SUM(amount_cents)::int AS cents, SUM(refunded_cents)::int AS refunded
            FROM payments WHERE ${inRange('created_at')} GROUP BY 1 ORDER BY 1`),
      one(`SELECT COUNT(*)::int AS n, AVG(score::float / NULLIF(max_score, 0)) AS avg_pct,
             COUNT(*) FILTER (WHERE source = 'legacy')::int AS legacy,
             COALESCE(SUM(cost_usd), 0)::float AS cost
           FROM usage_ledger WHERE kind = 'grade' AND status = 'ok' AND ${inRange('created_at')}`),
      many(`SELECT course_id AS key, COUNT(*)::int AS n, AVG(score::float / NULLIF(max_score, 0)) AS avg_pct
            FROM usage_ledger WHERE kind = 'grade' AND status = 'ok' AND ${inRange('created_at')} GROUP BY 1 ORDER BY 2 DESC`),
      many(`SELECT section_id AS key, COUNT(*)::int AS n, AVG(score::float / NULLIF(max_score, 0)) AS avg_pct
            FROM usage_ledger WHERE kind = 'grade' AND status = 'ok' AND ${inRange('created_at')} GROUP BY 1 ORDER BY 2 DESC`),
      many(`SELECT LEAST(4, FLOOR(score::float / NULLIF(max_score, 0) * 5))::int AS bucket, COUNT(*)::int AS n
            FROM usage_ledger WHERE kind = 'grade' AND status = 'ok' AND max_score > 0 AND ${inRange('created_at')} GROUP BY 1 ORDER BY 1`),
      one(`SELECT
             (SELECT COUNT(*) FROM events WHERE type IN ('landing_view', 'seo_view') AND ${inRange('created_at')})::int AS views,
             (SELECT COUNT(*) FROM users WHERE ${inRange('created_at')})::int AS signups,
             (SELECT COUNT(*) FROM (SELECT user_id, MIN(created_at) AS first FROM usage_ledger
                WHERE kind = 'grade' AND status = 'ok' AND source <> 'legacy' GROUP BY user_id) f WHERE ${inRange('f.first')})::int AS first_grading,
             (SELECT COUNT(DISTINCT user_id) FROM events WHERE type = 'paywall_shown' AND ${inRange('created_at')})::int AS paywall,
             (SELECT COUNT(DISTINCT user_id) FROM events WHERE type = 'checkout_started' AND ${inRange('created_at')})::int AS checkout,
             (SELECT COUNT(DISTINCT user_id) FROM events WHERE type = 'purchase_completed' AND ${inRange('created_at')})::int AS purchased`),
      one(`SELECT COALESCE(SUM(cost_usd), 0)::float AS total,
             COALESCE(SUM(cost_usd) FILTER (WHERE kind = 'generate'), 0)::float AS generate_cost,
             COALESCE(SUM(cost_usd) FILTER (WHERE kind = 'grade'), 0)::float AS grade_cost,
             COUNT(DISTINCT user_id)::int AS users_with_cost,
             COALESCE(SUM(input_tokens), 0)::float AS tin, COALESCE(SUM(output_tokens), 0)::float AS tout
           FROM usage_ledger WHERE ${inRange('created_at')}`),
      many(`SELECT u.id, u.email, COUNT(*)::int AS n, COALESCE(SUM(l.cost_usd), 0)::float AS cost
            FROM usage_ledger l JOIN users u ON u.id = l.user_id
            WHERE l.kind = 'grade' AND l.status = 'ok' AND ${inRange('l.created_at')} GROUP BY u.id, u.email ORDER BY n DESC LIMIT 10`),
      many(`SELECT u.id, u.email, COALESCE(SUM(l.cost_usd), 0)::float AS cost, COUNT(*)::int AS n
            FROM usage_ledger l JOIN users u ON u.id = l.user_id
            WHERE ${inRange('l.created_at')} GROUP BY u.id, u.email ORDER BY cost DESC LIMIT 10`),
      many(`SELECT u.id, u.email, u.created_at, MAX(e.created_at) AS last_paywall, COUNT(e.id)::int AS paywall_hits,
              BOOL_OR(EXISTS (SELECT 1 FROM events c WHERE c.user_id = u.id AND c.type = 'checkout_started')) AS started_checkout
            FROM users u JOIN events e ON e.user_id = u.id AND e.type = 'paywall_shown'
            WHERE NOT (u.plan = 'pass' AND COALESCE(u.plan_expires_at > now(), false))
              AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.user_id = u.id AND p.status = 'paid')
              AND u.disabled_at IS NULL
            GROUP BY u.id, u.email, u.created_at ORDER BY last_paywall DESC LIMIT 50`, []),
      one(`SELECT COUNT(*)::int AS n FROM users
           WHERE created_at < now() - interval '14 days' AND (last_active_at IS NULL OR last_active_at < now() - interval '14 days')`, []),
      many(`SELECT id, email, created_at FROM users ORDER BY created_at DESC LIMIT 8`, []),
    ]);

    const netCents = revenue.gross_cents - revenue.refunded_cents;
    const feesCents = revenue.purchases * config.feeFixedCents + Math.round(revenue.gross_cents * config.feePct / 100);
    const apiCents = Math.round(econ.total * 100);
    await audit(req, 'view_stats', null, { from, to });
    res.json({
      range: { from, to },
      users: { total: totals.users, today: totals.today, d7: totals.d7, d30: totals.d30, inRange: totals.in_range, signupsByDay },
      active,
      paid: {
        paidNow: plans.paid_now,
        payingCustomers: plans.paying_customers,
        conversionAllTime: plans.users ? plans.paying_customers / plans.users : 0,
      },
      revenue: {
        grossCents: revenue.gross_cents, refundedCents: revenue.refunded_cents, netCents, purchases: revenue.purchases, refunds: revenue.refunds,
        allTimeNetCents: revenue.all_time_net_cents, byDay: revenueByDay, byWeek: revenueByWeek,
      },
      gradings: {
        total: gradings.n, legacy: gradings.legacy, avgPct: gradings.avg_pct, bySubject, byType,
        distribution: [0, 1, 2, 3, 4].map((b) => ({ bucket: `${b * 20}-${b * 20 + 20}%`, n: dist.find((d) => d.bucket === b)?.n || 0 })),
      },
      funnel: [
        { step: 'Landing/SEO views', n: funnel.views },
        { step: 'Signups', n: funnel.signups },
        { step: 'First grading', n: funnel.first_grading },
        { step: 'Paywall shown', n: funnel.paywall },
        { step: 'Checkout started', n: funnel.checkout },
        { step: 'Purchase completed', n: funnel.purchased },
      ],
      economics: {
        apiCostUsd: econ.total, gradeCostUsd: econ.grade_cost, generateCostUsd: econ.generate_cost,
        avgCostPerGradingUsd: gradings.n ? gradings.cost / gradings.n : 0,
        costPerActiveUserUsd: econ.users_with_cost ? econ.total / econ.users_with_cost : 0,
        inputTokens: econ.tin, outputTokens: econ.tout,
        estFeesCents: feesCents,
        grossMarginCents: netCents - feesCents - apiCents,
        prices: config.price,
      },
      topByGradings: topGradings,
      topByCost: topCost,
      leads,
      inactiveUsers: inactive.n,
      recentSignups,
    });
  });

  return r;
}
