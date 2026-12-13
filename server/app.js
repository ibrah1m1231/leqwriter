// Express app factory (server.js starts it; tests create it against an in-memory database).
import express from 'express';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generatePrompt, gradeResponse, describeAiError, aiInfo } from './ai.js';
import { COURSES, getSection, getVariants, resolveSpec } from '../public/js/data.js';
import { config } from './config.js';
import { recordEvent, noteActivity, CLIENT_EVENT_TYPES } from './events.js';
import { getUsage, reserveGrading, completeLedger, failLedger, checkGenerate, logGenerate, maybeRewardReferral, LimitError } from './usage.js';
import { startCheckout, handleWebhook, paymentsInfo } from './payments/index.js';
import { newReferralCode } from './migrate.js';
import { canonicalEmail, EMAIL_RE, sha, isUuid } from './util.js';
import { adminRouter } from './admin.js';
import { mountPages } from './pages.js';
import { deleteUserData } from './account.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function createApp({ db, jwtSecret, limits = {} }) {
  const app = express();
  app.set('trust proxy', 1); // Render sits behind one proxy
  app.disable('x-powered-by');
  const L = { auth: 30, register: 10, grade: Number(process.env.GRADE_LIMIT_PER_HOUR || 25), generate: Number(process.env.GENERATE_LIMIT_PER_HOUR || 40), ...limits };

  // ---- security headers (no inline scripts anywhere; styles allow inline attributes used by the SPA) ----
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Frame-Options': 'DENY',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    });
    if (req.secure) res.set('Strict-Transport-Security', 'max-age=15552000');
    next();
  });
  app.use(compression({ filter: (req, res) => req.path !== '/api/grade' && compression.filter(req, res) }));

  const rl = (windowMs, limit, msg, key) => rateLimit({
    windowMs, limit, standardHeaders: 'draft-7', legacyHeaders: false,
    keyGenerator: key || ((req) => (req.user ? `u:${req.user.id}` : `ip:${req.ip}`)),
    validate: { keyGeneratorIpFallback: false },
    message: { error: msg },
  });
  const byIp = (req) => `ip:${req.ip}`;

  // ---- payment webhooks: raw body needed for signature verification, so this sits before express.json ----
  app.post('/api/webhooks/:provider', rl(60_000, 300, 'Too many requests', byIp), express.raw({ type: '*/*', limit: '1mb' }), async (req, res) => {
    try {
      const out = await handleWebhook(db, req.params.provider, req.body, req.headers);
      res.json({ ok: true, outcome: out.outcome });
    } catch (e) {
      const status = e.status && e.status < 500 ? e.status : 500;
      if (status >= 500) console.error('[webhook] processing failed', e);
      else console.warn('[webhook] rejected:', e.message);
      res.status(status).json({ error: status >= 500 ? 'webhook processing failed' : e.message });
    }
  });

  app.use(express.json({ limit: '1mb' }));
  app.use((req, _res, next) => { req.body ??= {}; next(); });

  // ---- auth ----
  const signToken = (u) => jwt.sign({ sub: u.id }, jwtSecret, { expiresIn: '30d' });
  const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, ...(u.is_admin ? { isAdmin: true } : {}) });

  app.use('/api', async (req, _res, next) => {
    const h = req.headers.authorization || '';
    if (h.startsWith('Bearer ')) {
      try {
        const { sub } = jwt.verify(h.slice(7), jwtSecret);
        const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [sub]);
        if (rows[0] && !rows[0].disabled_at) {
          req.user = rows[0];
          noteActivity(db, req.user.id);
        }
      } catch { /* invalid/expired token → treated as logged out */ }
    }
    next();
  });
  const requireAuth = (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'Please log in.', code: 'auth' }));

  const authLimit = rl(15 * 60_000, L.auth, 'Too many attempts. Wait a few minutes and try again.', byIp);
  const registerLimit = rl(24 * 3600_000, L.register, 'Too many accounts created from this network today.', byIp);

  app.post('/api/auth/register', authLimit, registerLimit, async (req, res) => {
    const name = String(req.body.name || '').trim().slice(0, 60);
    const email = String(req.body.email || '').trim().toLowerCase().slice(0, 254);
    const password = String(req.body.password || '');
    const ref = String(req.body.ref || '').trim().toUpperCase().slice(0, 16);
    if (!name) return res.status(400).json({ error: 'Please enter your name.' });
    if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Please enter a valid email.' });
    if (password.length < 8 || password.length > 200) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    const canon = canonicalEmail(email);
    const dup = await db.query('SELECT 1 FROM users WHERE email = $1 OR email_canonical = $2 LIMIT 1', [email, canon]);
    if (dup.rows.length) return res.status(409).json({ error: 'An account with that email already exists.' });
    let referrer = null;
    if (/^[A-Z0-9]{4,16}$/.test(ref)) {
      const { rows } = await db.query('SELECT id FROM users WHERE referral_code = $1 AND disabled_at IS NULL', [ref]);
      referrer = rows[0]?.id || null;
    }
    try {
      const id = crypto.randomUUID();
      const hash = await bcrypt.hash(password, 10);
      let user;
      for (let i = 0; i < 5 && !user; i++) {
        try {
          const { rows } = await db.query(
            `INSERT INTO users (id, email, name, password_hash, email_canonical, referral_code, referred_by, last_login_at, last_active_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, now(), now()) RETURNING *`,
            [id, email, name, hash, canon, newReferralCode(), referrer]);
          user = rows[0];
        } catch (e) {
          if (e.code === '23505' && /referral_code/.test(e.message + (e.constraint || ''))) continue;
          throw e;
        }
      }
      const utm = req.body.utm && typeof req.body.utm === 'object'
        ? Object.fromEntries(Object.entries(req.body.utm).slice(0, 5).map(([k, v]) => [String(k).slice(0, 20), String(v).slice(0, 80)])) : undefined;
      await recordEvent(db, { userId: user.id, type: 'signup', dedupeKey: `signup:${user.id}`, meta: { referred: Boolean(referrer), ...(utm ? { utm } : {}) } });
      if (referrer) await recordEvent(db, { userId: referrer, type: 'referral_signup', meta: { referredUserId: user.id } });
      res.json({ token: signToken(user), user: publicUser(user) });
    } catch (e) {
      if (e.code === '23505') return res.status(409).json({ error: 'An account with that email already exists.' });
      console.error(e);
      res.status(500).json({ error: 'Could not create account.' });
    }
  });

  app.post('/api/auth/login', authLimit, async (req, res) => {
    const email = String(req.body.email || '').trim().toLowerCase();
    const { rows } = await db.query('SELECT * FROM users WHERE email = $1', [email]);
    const user = rows[0];
    if (!user || !(await bcrypt.compare(String(req.body.password || ''), user.password_hash))) {
      return res.status(401).json({ error: 'Incorrect email or password.' });
    }
    if (user.disabled_at) return res.status(403).json({ error: 'This account has been disabled. Contact support if you think this is a mistake.' });
    await db.query('UPDATE users SET last_login_at = now(), last_active_at = now() WHERE id = $1', [user.id]);
    await recordEvent(db, { userId: user.id, type: 'login' });
    res.json({ token: signToken(user), user: publicUser(user) });
  });

  app.get('/api/auth/me', requireAuth, (req, res) => res.json({ user: publicUser(req.user) }));

  // Everything the account UI needs: plan, remaining usage, referral link, payment availability.
  app.get('/api/me', requireAuth, async (req, res) => {
    const u = req.user;
    const usage = await getUsage(db, u);
    const { rows: ref } = await db.query(
      `SELECT COUNT(*)::int AS signups, COUNT(*) FILTER (WHERE referral_rewarded_at IS NOT NULL)::int AS rewarded FROM users WHERE referred_by = $1`, [u.id]);
    const { rows: pays } = await db.query(
      `SELECT provider, status, amount_cents, currency, created_at FROM payments WHERE user_id = $1 ORDER BY created_at DESC LIMIT 10`, [u.id]);
    const base = config.appUrl || `${req.protocol}://${req.get('host')}`;
    res.json({
      user: publicUser(u),
      usage,
      referral: {
        code: u.referral_code,
        link: `${base}/?ref=${u.referral_code}`,
        signups: ref[0].signups,
        rewarded: ref[0].rewarded,
        bonusPerReferral: config.referralBonus,
        maxRewards: config.referralMaxRewards,
        wasReferred: Boolean(u.referred_by),
      },
      payments: pays.map((p) => ({ provider: p.provider, status: p.status, amountCents: p.amount_cents, currency: p.currency, createdAt: p.created_at })),
      billing: paymentsInfo(),
    });
  });

  // Self-service deletion: removes the account and everything tied to it (attempts, usage, events, payments rows).
  app.post('/api/account/delete', requireAuth, rl(3600_000, 5, 'Too many attempts.'), async (req, res) => {
    if (!(await bcrypt.compare(String(req.body.password || ''), req.user.password_hash))) {
      return res.status(401).json({ error: 'Incorrect password.' });
    }
    await deleteUserData(db, req.user.id);
    await recordEvent(db, { type: 'account_deleted_self', meta: {} });
    res.json({ ok: true });
  });

  // ---- config ----
  app.get('/api/config', (_req, res) => res.json({
    ai: { mode: aiInfo.mode },
    plans: { freeGradings: config.freeGradings, passDailyCap: config.passDailyCap, referralBonus: config.referralBonus },
    billing: paymentsInfo(),
  }));

  // ---- AI ----
  const validateSelection = ({ sectionId, courseId, unitId, variantId }) => {
    const section = getSection(sectionId);
    if (!section) return 'Unknown question type.';
    if (!section.courses.includes(courseId)) return 'That course does not use this question type.';
    if (unitId && unitId !== 'any' && !COURSES[courseId].units.some((u) => u.id === unitId)) return 'Unknown unit.';
    const variants = getVariants(section, courseId);
    if (variants.length && variantId && !variants.some((v) => v.id === variantId)) return 'Unknown question variant.';
    return null;
  };
  const aiReady = (_req, res, next) => (aiInfo.mode === 'off'
    ? res.status(503).json({ error: 'AI grading is not configured on this server yet.' }) : next());
  const limitResponse = async (req, res, e) => {
    if (e instanceof LimitError) {
      await recordEvent(db, { userId: req.user.id, type: 'paywall_shown', meta: { reason: e.code, path: req.path } });
      return res.status(e.status).json({ error: e.message, code: e.code, usage: e.usage, billing: paymentsInfo() });
    }
    return res.status(e.status || 500).json({ error: e.message, code: e.code });
  };

  app.post('/api/generate', requireAuth, aiReady, rl(3600_000, L.generate, "You've hit the hourly limit for new prompts. Take a break and try again soon."), async (req, res) => {
    const { sectionId, courseId, unitId, variantId, source } = req.body;
    const topic = String(req.body.topic || '').trim().slice(0, 200);
    const invalid = validateSelection(req.body);
    if (invalid) return res.status(400).json({ error: invalid });
    try { await checkGenerate(db, req.user); } catch (e) { return limitResponse(req, res, e); }
    const startedAt = Date.now();
    const meta = { sectionId, courseId, variantId };
    try {
      const out = await generatePrompt({ sectionId, courseId, unitId, variantId, topic, source: ['past', 'ai', 'any'].includes(source) ? source : 'any' });
      await logGenerate(db, req.user.id, { ok: true, model: out.model, usage: out.usage, meta, startedAt });
      await recordEvent(db, { userId: req.user.id, type: 'generate', meta: { sectionId, courseId, source: source || 'any', hasTopic: Boolean(topic) } });
      res.json({ prompt: out.prompt });
    } catch (e) {
      console.error('generate failed', e);
      await logGenerate(db, req.user.id, { ok: false, model: e.model, usage: e.usage, meta, startedAt, error: e.message });
      const { status, message } = describeAiError(e);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/grade', requireAuth, aiReady, rl(3600_000, L.grade, "You've hit the hourly grading limit. Take a break and try again soon."), async (req, res) => {
    const { sectionId, courseId, unitId, variantId, prompt, mode } = req.body;
    const response = String(req.body.response || '');
    const invalid = validateSelection(req.body);
    if (invalid) return res.status(400).json({ error: invalid });
    if (!prompt || typeof prompt !== 'object' || typeof prompt.prompt !== 'string' || JSON.stringify(prompt).length > 120_000) {
      return res.status(400).json({ error: 'Missing prompt.' });
    }
    if (response.trim().split(/\s+/).length < 5) return res.status(400).json({ error: 'Write a bit more before submitting.' });
    if (response.length > 40000) return res.status(400).json({ error: 'Response is too long.' });
    const timed = req.body.timed !== false;
    const gmode = mode === 'guided' ? 'guided' : 'normal';

    let reservation;
    try {
      reservation = await reserveGrading(db, req.user.id, { sectionId, courseId, variantId, mode: gmode, timed });
    } catch (e) { return limitResponse(req, res, e); }

    res.writeHead(200, {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
      Connection: 'keep-alive',
    });
    const send = (obj) => res.write(`${JSON.stringify(obj)}\n`);
    const heartbeat = setInterval(() => send({ t: 'ping' }), 8000);
    const abort = new AbortController();
    res.on('close', () => { if (!res.writableFinished) abort.abort(); });
    const startedAt = Date.now();

    try {
      const timeUsedSec = Math.max(0, Math.round(Number(req.body.timeUsedSec) || 0));
      const { grade, usage, model } = await gradeResponse(
        { sectionId, courseId, variantId, prompt, response, timeUsedSec },
        (d) => send({ t: 'delta', d }),
        abort.signal,
      );
      const spec = resolveSpec(sectionId, courseId, variantId);
      const attempt = {
        id: crypto.randomUUID(),
        sectionId, courseId, unitId: unitId || 'any', variantId: variantId || null,
        mode: gmode,
        topic: String(req.body.topic || '').slice(0, 200),
        timed,
        timeUsedSec, timeLimitSec: spec.minutes * 60,
        prompt, response, grade,
        createdAt: new Date().toISOString(),
      };
      await db.query('INSERT INTO attempts (id, user_id, data, created_at) VALUES ($1, $2, $3, $4)', [attempt.id, req.user.id, attempt, attempt.createdAt]);
      const cost = await completeLedger(db, reservation.ledgerId, { attemptId: attempt.id, score: grade.score, maxScore: grade.maxScore, model, usage, startedAt });
      await recordEvent(db, {
        userId: req.user.id, type: 'grading_completed',
        meta: { attemptId: attempt.id, sectionId, courseId, variantId: variantId || null, mode: gmode, timed, score: grade.score, maxScore: grade.maxScore, source: reservation.source, costUsd: Number(cost.costUsd.toFixed(5)) },
      });
      if (reservation.source === 'bonus') await recordEvent(db, { userId: req.user.id, type: 'bonus_spent', meta: { attemptId: attempt.id } });
      await maybeRewardReferral(db, req.user.id);
      const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [req.user.id]);
      send({ t: 'done', attempt, saved: true, usage: await getUsage(db, rows[0]) });
    } catch (e) {
      await failLedger(db, reservation.ledgerId, { error: abort.signal.aborted ? 'client_aborted' : e.message, model: e.model, usage: e.usage }).catch((x) => console.error(x));
      await recordEvent(db, { userId: req.user.id, type: 'grading_failed', meta: { sectionId, courseId, aborted: abort.signal.aborted, error: String(e.message).slice(0, 200) } });
      if (!abort.signal.aborted) {
        console.error('grade failed', e);
        send({ t: 'error', error: describeAiError(e).message });
      }
    } finally {
      clearInterval(heartbeat);
      res.end();
    }
  });

  // ---- history ----
  app.get('/api/attempts', requireAuth, async (req, res) => {
    const { rows } = await db.query('SELECT data FROM attempts WHERE user_id = $1 ORDER BY created_at DESC LIMIT 500', [req.user.id]);
    res.json({ attempts: rows.map((r) => r.data) });
  });
  app.get('/api/attempts/:id', requireAuth, async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Not found' });
    const { rows } = await db.query('SELECT data FROM attempts WHERE user_id = $1 AND id = $2', [req.user.id, req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Not found' });
    res.json({ attempt: rows[0].data });
  });
  app.delete('/api/attempts/:id', requireAuth, async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Not found' });
    // Deleting an attempt removes the essay; the usage ledger row stays, so it still counts toward limits.
    await db.query('DELETE FROM attempts WHERE user_id = $1 AND id = $2', [req.user.id, req.params.id]);
    res.json({ ok: true });
  });
  // Move legacy guest attempts (graded in-browser before accounts were metered) into the account.
  // They are history only: they never touch the usage ledger.
  app.post('/api/attempts/import', requireAuth, rl(3600_000, 10, 'Too many imports.'), async (req, res) => {
    const list = Array.isArray(req.body.attempts) ? req.body.attempts.slice(0, 100) : [];
    let imported = 0;
    for (const a of list) {
      if (!a || !getSection(a.sectionId) || !a.grade || typeof a.response !== 'string' || JSON.stringify(a).length > 150_000) continue;
      const id = isUuid(a.id) ? a.id : crypto.randomUUID();
      const createdAt = Number.isNaN(Date.parse(a.createdAt)) ? new Date().toISOString() : a.createdAt;
      const r = await db.query('INSERT INTO attempts (id, user_id, data, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING',
        [id, req.user.id, { ...a, id, createdAt, imported: true }, createdAt]);
      imported += r.affectedRows ?? r.rowCount ?? 0;
    }
    res.json({ imported });
  });

  // ---- checkout ----
  app.post('/api/checkout', requireAuth, rl(3600_000, 10, 'Too many checkout attempts. Try again later.'), async (req, res) => {
    const usage = await getUsage(db, req.user);
    if (usage.plan === 'pass') return res.status(409).json({ error: 'You already have the Season Pass.' });
    try {
      const base = config.appUrl || `${req.protocol}://${req.get('host')}`;
      const out = await startCheckout(req.user, base);
      await recordEvent(db, { userId: req.user.id, type: 'checkout_started', meta: { manual: Boolean(out.manual), checkoutId: out.id || null } });
      res.json({ url: out.url, manual: Boolean(out.manual) });
    } catch (e) {
      res.status(e.status || 500).json({ error: e.message });
    }
  });

  // ---- client-reported funnel events (whitelisted types only) ----
  app.post('/api/events', rl(60_000, 30, 'Too many events', byIp), async (req, res) => {
    const type = String(req.body.type || '');
    if (!CLIENT_EVENT_TYPES.has(type)) return res.status(400).json({ error: 'Unknown event' });
    const reason = String(req.body.reason || '').slice(0, 40);
    const day = new Date().toISOString().slice(0, 10);
    const who = req.user ? req.user.id : sha(`${req.ip}|${req.get('user-agent')}|${day}|${jwtSecret}`).slice(0, 16);
    await recordEvent(db, {
      userId: req.user?.id || null, type, source: 'client', meta: reason ? { reason } : {},
      dedupeKey: type === 'paywall_shown' ? null : `${type}:${who}:${day}`,
    });
    res.json({ ok: true });
  });

  app.get('/api/health', (_req, res) => res.json({ ok: true }));

  // ---- admin API (404 for everyone who isn't an admin) ----
  app.use('/api/admin', rl(15 * 60_000, 600, 'Too many requests'), adminRouter({ db }));
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

  // ---- pages + static ----
  mountPages(app, { db, root, jwtSecret });
  // JS/CSS revalidate on every load (cheap 304s via ETag) so a deploy never leaves visitors on stale code;
  // icons and other assets can be cached for a day.
  app.use(express.static(path.join(root, 'public'), {
    index: false,
    setHeaders: (res, file) => res.set('Cache-Control', /\.(js|css|html)$/.test(file) ? 'no-cache' : 'public, max-age=86400'),
  }));
  app.use((req, res) => res.status(404).sendFile(path.join(root, 'public', '404.html')));
  return app;
}
