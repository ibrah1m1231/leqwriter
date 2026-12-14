// Plans, usage limits and the grading ledger. Every check here runs server-side on every request;
// the browser only ever displays what this module returns.
import crypto from 'node:crypto';
import { config, estimateCostUsd } from './config.js';
import { recordEvent } from './events.js';

const DAY_START = `(date_trunc('day', now() AT TIME ZONE $2) AT TIME ZONE $2)`;

export const isPassActive = (u) => u?.plan === 'pass' && u.plan_expires_at && new Date(u.plan_expires_at) > new Date();

// Which gradings count (pending = in progress, so parallel requests can't overspend; failed never counts):
//   free tier: source 'free'.  Day + week caps: source 'pass' only.  Season cap: 'pass' + 'bonus' made since
//   the Pass started, so bonus gradings can go past a day/week cap but never past the season cap.
// An admin "reset usage" (users.usage_reset_at) clears every counter, which is how support lifts a cap.
const COUNTED = `l.user_id = $1 AND l.kind = 'grade' AND l.status IN ('pending', 'ok')
       AND l.created_at > COALESCE(u.usage_reset_at, '-infinity'::timestamptz)`;

async function counts(q, userId) {
  const { rows } = await q.query(
    `SELECT
       COUNT(*) FILTER (WHERE l.source = 'free') ::int AS free_used,
       COUNT(*) FILTER (WHERE l.source = 'pass' AND l.created_at >= ${DAY_START}) ::int AS pass_today,
       COUNT(*) FILTER (WHERE l.source = 'pass' AND l.created_at > now() - interval '7 days') ::int AS pass_week,
       COUNT(*) FILTER (WHERE l.source IN ('pass', 'bonus') AND l.created_at >= COALESCE(u.pass_started_at, '-infinity'::timestamptz)) ::int AS season_used
     FROM usage_ledger l JOIN users u ON u.id = l.user_id
     WHERE ${COUNTED}`,
    [userId, config.dailyResetTz],
  );
  const { rows: r2 } = await q.query(`SELECT ${DAY_START.replaceAll('$2', '$1')} + interval '1 day' AS resets_at`, [config.dailyResetTz]);
  const c = { freeUsed: rows[0].free_used, passToday: rows[0].pass_today, passWeek: rows[0].pass_week, seasonUsed: rows[0].season_used, resetsAt: r2[0].resets_at, weekFreesAt: null };
  // Rolling week: at the cap, the next slot opens 7 days after the grading that has to age out first.
  if (c.passWeek >= config.passWeeklyCap) {
    const { rows: r3 } = await q.query(
      `SELECT l.created_at + interval '7 days' AS frees_at FROM usage_ledger l JOIN users u ON u.id = l.user_id
        WHERE ${COUNTED} AND l.source = 'pass' AND l.created_at > now() - interval '7 days'
        ORDER BY l.created_at ASC OFFSET $2 LIMIT 1`,
      [userId, c.passWeek - config.passWeeklyCap]);
    c.weekFreesAt = r3[0]?.frees_at ?? null;
  }
  return c;
}

const iso = (d) => (d ? new Date(d).toISOString() : null);

/** Snapshot of what a user can do right now. `user` is a users row (snake_case). */
export async function getUsage(q, user) {
  const c = await counts(q, user.id);
  const pass = isPassActive(user);
  const bonus = Math.max(0, user.bonus_credits || 0);
  const freeLeft = Math.max(0, config.freeGradings - c.freeUsed);
  const leftToday = Math.max(0, config.passDailyCap - c.passToday);
  const leftThisWeek = Math.max(0, config.passWeeklyCap - c.passWeek);
  const seasonLeft = Math.max(0, config.passSeasonCap - c.seasonUsed);
  const passLeftNow = Math.min(leftToday, leftThisWeek, seasonLeft); // gradings the Pass itself covers right now
  let reason = null;
  let availableAt = null; // when a blocked user can grade again (null = not blocked, or not until support helps)
  if (pass) {
    if (!seasonLeft) reason = 'season_cap';
    else if (!passLeftNow && !bonus) {
      // Report the cap that lasts longest, so "you can grade again at …" is true.
      const ends = [];
      if (!leftToday) ends.push(['daily_cap', new Date(c.resetsAt)]);
      if (!leftThisWeek && c.weekFreesAt) ends.push(['weekly_cap', new Date(c.weekFreesAt)]);
      ends.sort((a, b) => b[1] - a[1]);
      [reason, availableAt] = ends[0] || ['weekly_cap', null];
    }
  } else if (!freeLeft && !bonus) reason = 'free_limit';
  return {
    plan: pass ? 'pass' : 'free',
    planName: pass ? config.passName : 'Free',
    passExpiresAt: pass ? user.plan_expires_at : null,
    freeLimit: config.freeGradings,
    freeUsed: Math.min(c.freeUsed, config.freeGradings),
    freeLeft,
    dailyCap: config.passDailyCap,
    usedToday: c.passToday,
    leftToday: pass ? leftToday : 0,
    weeklyCap: config.passWeeklyCap,
    usedThisWeek: c.passWeek,
    leftThisWeek: pass ? leftThisWeek : 0,
    weekFreesAt: pass ? iso(c.weekFreesAt) : null,
    seasonCap: config.passSeasonCap,
    seasonUsed: pass ? c.seasonUsed : 0,
    seasonLeft: pass ? seasonLeft : 0,
    bonusCredits: bonus,
    // Bonus gradings top up a day/week cap but never go past the season cap.
    gradingsLeft: pass ? Math.min(seasonLeft, passLeftNow + bonus) : freeLeft + bonus,
    canGrade: !reason,
    reason,
    availableAt: iso(availableAt),
    resetsAt: c.resetsAt,
  };
}

const whenText = (d) => new Date(d).toLocaleString('en-US', { timeZone: config.dailyResetTz, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });

/** The message a user sees when a cap stops a grading. Exported for tests. Nothing was used up in any case. */
export function limitMessage(reason, usage = {}) {
  switch (reason) {
    case 'daily_cap':
      return `You've used today's ${config.passDailyCap} gradings. You can grade again ${usage.availableAt ? `on ${whenText(usage.availableAt)}` : 'tomorrow'} (the daily limit resets at midnight). Your draft is safe, and this didn't use up a grading.`;
    case 'weekly_cap':
      return `You've used ${config.passWeeklyCap} gradings in the last 7 days. The weekly limit is rolling, so each grading frees up 7 days after you made it. You can grade again ${usage.availableAt ? `on ${whenText(usage.availableAt)}` : 'within 7 days'}. This didn't use up a grading.`;
    case 'season_cap':
      return `You've used all ${config.passSeasonCap} gradings included with your ${config.passName}. That's the fair-use limit that keeps the Pass affordable for everyone. If you need more before your exam, email ${config.supportEmail} and we'll help. This didn't use up a grading.`;
    default:
      return `You've used your ${config.freeGradings} free gradings. Get the ${config.passName} to keep going.`;
  }
}

export class LimitError extends Error {
  constructor(reason, usage) {
    super(limitMessage(reason, usage));
    this.status = reason === 'free_limit' ? 402 : 429;
    this.code = reason;
    this.usage = usage;
  }
}

/**
 * Atomically checks the plan and reserves one grading (a 'pending' ledger row).
 * The user row is locked for the duration, so parallel requests can't overspend.
 */
/** The same answer to the same question was already graded (or is being graded right now). Nothing is reserved. */
export class DuplicateError extends Error {
  constructor(kind, attemptId = null) {
    super(kind === 'in_progress'
      ? "We're already grading this exact answer. Wait for that result. This didn't use up another grading."
      : "You already graded this exact answer, so here's that result. Change your answer to grade it again. This didn't use up a grading.");
    this.status = 409;
    this.code = kind === 'in_progress' ? 'duplicate_in_progress' : 'duplicate';
    this.attemptId = attemptId;
  }
}

// A crashed or abandoned grading leaves a 'pending' row; after this long it no longer blocks a resubmit.
const PENDING_BLOCK_MINUTES = 10;

export async function reserveGrading(db, userId, meta = {}) {
  return db.tx(async (q) => {
    // Locking the user row serializes this user's reservations, so two simultaneous submits
    // (double click, two tabs) can't both pass the duplicate check or both take the last grading.
    const { rows } = await q.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [userId]);
    const user = rows[0];
    if (!user || user.disabled_at) throw Object.assign(new Error('Account unavailable.'), { status: 403 });
    if (meta.fingerprint) {
      const { rows: prev } = await q.query(
        `SELECT l.status, l.attempt_id FROM usage_ledger l
          WHERE l.user_id = $1 AND l.kind = 'grade' AND l.fingerprint = $2
            AND ((l.status = 'pending' AND l.created_at > now() - make_interval(mins => $3))
              OR (l.status = 'ok' AND l.created_at > now() - make_interval(mins => $4)
                  AND EXISTS (SELECT 1 FROM attempts a WHERE a.id = l.attempt_id AND a.user_id = l.user_id)))
          ORDER BY l.created_at DESC LIMIT 1`,
        [userId, meta.fingerprint, PENDING_BLOCK_MINUTES, meta.duplicateMinutes ?? 24 * 60]);
      if (prev[0]) throw new DuplicateError(prev[0].status === 'pending' ? 'in_progress' : 'done', prev[0].attempt_id);
    }
    const usage = await getUsage(q, user);
    if (!usage.canGrade) throw new LimitError(usage.reason, usage);
    const pass = usage.plan === 'pass';
    // Pass holders use their Pass first; a bonus credit only covers a grading when the day or week cap is used up
    // (and the season cap still has room: getUsage already refused otherwise).
    const passCovers = Math.min(usage.leftToday, usage.leftThisWeek, usage.seasonLeft) > 0;
    const source = pass ? (passCovers ? 'pass' : 'bonus') : (usage.freeLeft > 0 ? 'free' : 'bonus');
    if (source === 'bonus') await q.query('UPDATE users SET bonus_credits = bonus_credits - 1 WHERE id = $1 AND bonus_credits > 0', [userId]);
    const id = crypto.randomUUID();
    await q.query(
      `INSERT INTO usage_ledger (id, user_id, kind, status, source, section_id, course_id, variant_id, mode, timed, fingerprint)
       VALUES ($1, $2, 'grade', 'pending', $3, $4, $5, $6, $7, $8, $9)`,
      [id, userId, source, meta.sectionId || null, meta.courseId || null, meta.variantId || null, meta.mode || null, meta.timed ?? null, meta.fingerprint || null],
    );
    return { ledgerId: id, source };
  });
}

function usageCols(u = {}) {
  const t = {
    inputTokens: u.input_tokens || 0,
    outputTokens: u.output_tokens || 0,
    cacheReadTokens: u.cache_read_input_tokens || 0,
    cacheWriteTokens: u.cache_creation_input_tokens || 0,
  };
  return { ...t, costUsd: estimateCostUsd(t) };
}

export async function completeLedger(db, ledgerId, { attemptId = null, score = null, maxScore = null, model = null, usage = null, startedAt = Date.now() }) {
  const t = usageCols(usage || {});
  await db.query(
    `UPDATE usage_ledger SET status = 'ok', completed_at = now(), attempt_id = $2, score = $3, max_score = $4, model = $5,
       input_tokens = $6, output_tokens = $7, cache_read_tokens = $8, cache_write_tokens = $9, cost_usd = $10, duration_ms = $11
     WHERE id = $1`,
    [ledgerId, attemptId, score, maxScore, model, t.inputTokens, t.outputTokens, t.cacheReadTokens, t.cacheWriteTokens, t.costUsd, Date.now() - startedAt],
  );
  return t;
}

/** Marks a reservation failed (doesn't count) and gives back a spent bonus credit. Tokens still cost money, so record them. */
export async function failLedger(db, ledgerId, { error = 'failed', model = null, usage = null } = {}) {
  const t = usageCols(usage || {});
  await db.tx(async (q) => {
    const { rows } = await q.query(
      `UPDATE usage_ledger SET status = 'failed', completed_at = now(), error = $2, model = COALESCE($3, model),
         input_tokens = $4, output_tokens = $5, cache_read_tokens = $6, cache_write_tokens = $7, cost_usd = $8
       WHERE id = $1 AND status = 'pending' RETURNING user_id, source`,
      [ledgerId, String(error).slice(0, 300), model, t.inputTokens, t.outputTokens, t.cacheReadTokens, t.cacheWriteTokens, t.costUsd],
    );
    if (rows[0]?.source === 'bonus') await q.query('UPDATE users SET bonus_credits = bonus_credits + 1 WHERE id = $1', [rows[0].user_id]);
  });
}

/** Prompt generation is not metered against the plan, but costs money: daily cap + ledger entry. */
export async function checkGenerate(db, user) {
  const usage = await getUsage(db, user);
  if (usage.plan !== 'pass' && !usage.canGrade) throw new LimitError('free_limit', usage);
  const { rows } = await db.query(
    `SELECT COUNT(*)::int AS n FROM usage_ledger WHERE user_id = $1 AND kind = 'generate' AND status <> 'failed' AND created_at >= ${DAY_START}`,
    [user.id, config.dailyResetTz],
  );
  if (rows[0].n >= config.generateLimitPerDay) {
    throw Object.assign(new Error(`You've generated ${config.generateLimitPerDay} prompts today. Reuse one from your history, or come back tomorrow.`), { status: 429, code: 'generate_cap' });
  }
}

export async function logGenerate(db, userId, { ok, model, usage, meta = {}, startedAt, error }) {
  const t = usageCols(usage || {});
  await db.query(
    `INSERT INTO usage_ledger (id, user_id, kind, status, source, completed_at, section_id, course_id, variant_id, model,
       input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, duration_ms, error)
     VALUES ($1, $2, 'generate', $3, 'unmetered', now(), $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
    [crypto.randomUUID(), userId, ok ? 'ok' : 'failed', meta.sectionId || null, meta.courseId || null, meta.variantId || null, model,
      t.inputTokens, t.outputTokens, t.cacheReadTokens, t.cacheWriteTokens, t.costUsd, Date.now() - (startedAt || Date.now()), error ? String(error).slice(0, 300) : null],
  ).catch((e) => console.error('[usage] logGenerate', e.message));
}

/** Referral reward: when a referred user completes their first grading, both sides get bonus gradings (once). */
export async function maybeRewardReferral(db, userId) {
  const rewarded = await db.tx(async (q) => {
    const { rows } = await q.query(
      `UPDATE users SET referral_rewarded_at = now()
       WHERE id = $1 AND referred_by IS NOT NULL AND referral_rewarded_at IS NULL RETURNING referred_by`, [userId]);
    if (!rows[0]) return null;
    const referrer = rows[0].referred_by;
    const { rows: c } = await q.query('SELECT COUNT(*)::int AS n FROM users WHERE referred_by = $1 AND referral_rewarded_at IS NOT NULL AND id <> $2', [referrer, userId]);
    const referrerCapped = c[0].n >= config.referralMaxRewards;
    await q.query('UPDATE users SET bonus_credits = bonus_credits + $2 WHERE id = $1', [userId, config.referralBonus]);
    if (!referrerCapped) await q.query('UPDATE users SET bonus_credits = bonus_credits + $2 WHERE id = $1', [referrer, config.referralBonus]);
    return { referrer, referrerCapped };
  });
  if (!rewarded) return false;
  await recordEvent(db, { userId, type: 'bonus_earned', meta: { amount: config.referralBonus, reason: 'referred_signup_first_grading' } });
  if (!rewarded.referrerCapped) {
    await recordEvent(db, { userId: rewarded.referrer, type: 'bonus_earned', meta: { amount: config.referralBonus, reason: 'referral', referredUserId: userId } });
  }
  return true;
}
