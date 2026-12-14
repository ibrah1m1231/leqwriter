// Season Pass fair-use caps: 10 per calendar day, 40 per rolling 7 days, 250 per Pass (season), and how bonus
// credits interact with them. A capped request never reserves a grading, so the AI is never called for it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, config } from './helpers.js';
import { grantPass, revokePass } from '../server/billing.js';
import { limitMessage } from '../server/usage.js';

let s;
before(async () => { s = await startServer(); });
after(async () => { await s.close(); });

/** A Pass holder whose season started `startedAgo` ago (SQL interval), with optional bonus credits. */
async function passUser({ startedAgo = '60 days', bonus = 0 } = {}) {
  const u = await s.signup();
  await grantPass(s.db, u.id, { by: 'test' });
  await s.db.query(`UPDATE users SET pass_started_at = now() - $2::interval, bonus_credits = $3 WHERE id = $1`, [u.id, startedAgo, bonus]);
  return u;
}

/** Inserts n successful past gradings (no AI involved) at now() - ago. */
async function seed(u, n, ago, source = 'pass') {
  await s.db.query(
    `INSERT INTO usage_ledger (id, user_id, kind, status, source, created_at)
     SELECT gen_random_uuid(), $1, 'grade', 'ok', $2, now() - $3::interval FROM generate_series(1, $4)`,
    [u.id, source, ago, n]);
}

const ledgerCount = async (u) => (await s.db.query(`SELECT COUNT(*)::int AS n FROM usage_ledger WHERE user_id = $1 AND kind = 'grade'`, [u.id])).rows[0].n;
const sources = async (u) => (await s.db.query(
  `SELECT source, COUNT(*)::int AS n FROM usage_ledger WHERE user_id = $1 AND kind = 'grade' AND status = 'ok' AND created_at > now() - interval '1 minute' GROUP BY source ORDER BY source`, [u.id])).rows;
const minutesFromNow = (isoDate) => (new Date(isoDate) - Date.now()) / 60000;

test('defaults are 10 a day, 40 a rolling week and 250 a season, and /api/me reports all three', async () => {
  assert.equal(config.passDailyCap, 10);
  assert.equal(config.passWeeklyCap, 40);
  assert.equal(config.passSeasonCap, 250);
  const u = await passUser();
  await seed(u, 3, '2 days');
  const { usage } = await s.me(u.token);
  assert.equal(usage.plan, 'pass');
  assert.deepEqual(
    [usage.dailyCap, usage.leftToday, usage.weeklyCap, usage.usedThisWeek, usage.leftThisWeek, usage.seasonCap, usage.seasonUsed, usage.seasonLeft, usage.gradingsLeft],
    [10, 10, 40, 3, 37, 250, 3, 247, 10]);
  const cfg = (await s.req('GET', '/api/config')).json;
  assert.equal(cfg.plans.passWeeklyCap, 40);
  assert.equal(cfg.plans.passSeasonCap, 250);
});

test('weekly cap on its own: 40 in the last 7 days blocks even with gradings left today', async () => {
  const u = await passUser();
  await seed(u, 40, '3 days');
  const before = await ledgerCount(u);
  const r = await s.grade(u.token);
  assert.equal(r.status, 429);
  assert.equal(r.json.code, 'weekly_cap');
  assert.equal(r.json.usage.leftToday, 10, 'the daily cap is not what stopped it');
  assert.equal(r.json.usage.leftThisWeek, 0);
  assert.ok(Math.abs(minutesFromNow(r.json.usage.availableAt) - 4 * 24 * 60) < 2, 'frees up 7 days after those gradings, i.e. in 4 days');
  assert.match(r.json.error, /40 gradings in the last 7 days/);
  assert.match(r.json.error, /didn't use up a grading/);
  assert.equal(await ledgerCount(u), before, 'nothing reserved, so no AI call');
});

test('the week is rolling: a grading stops counting exactly 7 days after it was made', async () => {
  const u = await passUser();
  await seed(u, 39, '6 days 23 hours');
  await seed(u, 1, '7 days 1 minute'); // just outside the window
  assert.equal((await s.me(u.token)).usage.usedThisWeek, 39);
  assert.equal((await s.grade(u.token)).status, 200, '40th grading in the window is allowed');
  const capped = await s.grade(u.token);
  assert.equal(capped.json.code, 'weekly_cap');
  assert.ok(Math.abs(minutesFromNow(capped.json.usage.availableAt) - 60) < 2, 'next slot opens when the oldest one ages out, in 1 hour');
  await s.db.query(`UPDATE usage_ledger SET created_at = now() - interval '7 days 1 minute' WHERE user_id = $1 AND created_at < now() - interval '6 days'`, [u.id]);
  assert.equal((await s.grade(u.token)).status, 200, 'allowed again once those 39 are older than 7 days');
});

test('daily cap on its own still works, and reports midnight as the time it lifts', async () => {
  const u = await passUser();
  for (let i = 0; i < 10; i++) assert.equal((await s.grade(u.token)).status, 200);
  const r = await s.grade(u.token);
  assert.equal(r.status, 429);
  assert.equal(r.json.code, 'daily_cap');
  assert.equal(r.json.usage.availableAt, new Date(r.json.usage.resetsAt).toISOString());
  assert.match(r.json.error, /today's 10 gradings/);
  assert.match(r.json.error, /resets at midnight/);
});

test('when the day and week caps are both hit, the message gives the later of the two times', async () => {
  const u = await passUser();
  await seed(u, 30, '1 day');
  for (let i = 0; i < 10; i++) assert.equal((await s.grade(u.token)).status, 200);
  const r = await s.grade(u.token);
  assert.equal(r.json.code, 'weekly_cap', 'week frees up in ~6 days, after tomorrow\'s daily reset');
  assert.ok(minutesFromNow(r.json.usage.availableAt) > 5 * 24 * 60);
});

test('season cap on its own: 250 gradings on this Pass blocks, explains fair use and gives the support email', async () => {
  const u = await passUser({ bonus: 5 });
  await seed(u, 250, '10 days');
  const before = await ledgerCount(u);
  const r = await s.grade(u.token);
  assert.equal(r.status, 429);
  assert.equal(r.json.code, 'season_cap');
  assert.equal(r.json.usage.seasonLeft, 0);
  assert.equal(r.json.usage.gradingsLeft, 0);
  assert.equal(r.json.usage.availableAt, null, 'it does not come back on its own');
  assert.match(r.json.error, /all 250 gradings/);
  assert.match(r.json.error, /fair-use/);
  assert.ok(r.json.error.includes(config.supportEmail));
  assert.equal((await s.me(u.token)).usage.bonusCredits, 5, 'bonus credits are not spent past the season cap');
  assert.equal(await ledgerCount(u), before);
  // Blank answers are still turned away first, with their own message.
  const blank = await s.grade(u.token, { response: '   ' });
  assert.equal(blank.status, 400);
  assert.equal(blank.json.code, 'empty');
});

test('the season window starts at purchase: gradings from before the Pass do not count', async () => {
  const u = await passUser({ startedAgo: '5 days' });
  await seed(u, 250, '10 days');
  assert.equal((await s.me(u.token)).usage.seasonUsed, 0);
  assert.equal((await s.grade(u.token)).status, 200);
});

test('re-activating an active Pass keeps its season window; a new Pass after a revoke starts a new one', async () => {
  const u = await passUser({ startedAgo: '30 days' });
  const start = async () => (await s.db.query('SELECT pass_started_at FROM users WHERE id = $1', [u.id])).rows[0].pass_started_at;
  const first = await start();
  await grantPass(s.db, u.id, { by: 'test' }); // e.g. a repeated webhook or an admin re-grant
  assert.equal(String(await start()), String(first), 'unchanged, so a re-grant cannot reset the season cap');
  await revokePass(s.db, u.id, { by: 'test' });
  await grantPass(s.db, u.id, { by: 'test' });
  assert.ok(new Date(await start()) > new Date(first), 'a genuinely new Pass gets a new season');
});

test('bonus credits top up the daily cap, and count toward the season cap', async () => {
  const u = await passUser({ bonus: 2 });
  for (let i = 0; i < 10; i++) assert.equal((await s.grade(u.token)).status, 200);
  assert.equal((await s.me(u.token)).usage.gradingsLeft, 2, 'only the bonus is left today');
  for (let i = 0; i < 2; i++) assert.equal((await s.grade(u.token)).status, 200, `bonus grading ${i + 1}`);
  const r = await s.grade(u.token);
  assert.equal(r.json.code, 'daily_cap');
  assert.deepEqual(await sources(u), [{ source: 'bonus', n: 2 }, { source: 'pass', n: 10 }]);
  const me = (await s.me(u.token)).usage;
  assert.equal(me.bonusCredits, 0);
  assert.equal(me.usedToday, 10, 'bonus gradings do not use up the day');
  assert.equal(me.seasonUsed, 12, 'but they do count toward the season');
});

test('bonus credits top up the weekly cap', async () => {
  const u = await passUser({ bonus: 1 });
  await seed(u, 40, '2 days');
  assert.equal((await s.grade(u.token)).status, 200);
  assert.deepEqual(await sources(u), [{ source: 'bonus', n: 1 }]);
  assert.equal((await s.grade(u.token)).json.code, 'weekly_cap');
});

test('bonus credits never take a Pass past the season cap', async () => {
  const u = await passUser({ bonus: 3 });
  await seed(u, 248, '10 days');
  assert.equal((await s.me(u.token)).usage.gradingsLeft, 2, 'capped by the season, not 10 + 3');
  for (let i = 0; i < 2; i++) assert.equal((await s.grade(u.token)).status, 200);
  const r = await s.grade(u.token);
  assert.equal(r.json.code, 'season_cap');
  assert.equal((await s.me(u.token)).usage.bonusCredits, 3, 'bonus kept, nothing spent');
});

test('concurrency at the season edge: 5 simultaneous submits with 1 grading left give exactly 1 grading', async () => {
  const u = await passUser({ bonus: 2 });
  await seed(u, 249, '10 days');
  const results = await Promise.all(Array.from({ length: 5 }, () => s.grade(u.token)));
  assert.equal(results.filter((r) => r.status === 200 && r.done).length, 1);
  assert.equal(results.filter((r) => r.status === 429 && r.json.code === 'season_cap').length, 4);
  const { rows } = await s.db.query(`SELECT COUNT(*)::int AS n FROM usage_ledger WHERE user_id = $1 AND source IN ('pass', 'bonus') AND status IN ('pending', 'ok')`, [u.id]);
  assert.equal(rows[0].n, 250, 'never more than the season cap');
  assert.equal((await s.me(u.token)).usage.bonusCredits, 2);
});

test('concurrency at the weekly edge: 1 Pass grading + 1 bonus left, 4 submits give exactly 2', async () => {
  const u = await passUser({ bonus: 1 });
  await seed(u, 39, '3 days');
  const results = await Promise.all(Array.from({ length: 4 }, () => s.grade(u.token)));
  assert.equal(results.filter((r) => r.status === 200 && r.done).length, 2);
  assert.equal(results.filter((r) => r.status === 429 && r.json.code === 'weekly_cap').length, 2);
  assert.deepEqual(await sources(u), [{ source: 'bonus', n: 1 }, { source: 'pass', n: 1 }]);
});

test('failed gradings never count toward any cap', async () => {
  const u = await passUser();
  await seed(u, 249, '10 days');
  const failed = await s.grade(u.token, { response: 'An answer about canals and factories with MOCK_FAIL inside it to force an error.' });
  assert.ok(failed.error);
  const me = (await s.me(u.token)).usage;
  assert.deepEqual([me.seasonLeft, me.leftToday, me.usedThisWeek], [1, 10, 0]);
});

test('an admin usage reset lifts a season cap (how support can help)', async () => {
  const u = await passUser();
  await seed(u, 250, '10 days');
  assert.equal((await s.grade(u.token)).json.code, 'season_cap');
  await s.db.query('UPDATE users SET usage_reset_at = now() WHERE id = $1', [u.id]);
  assert.equal((await s.grade(u.token)).status, 200);
});

test('cap messages: clear, say when it comes back, and never claim a grading was used', () => {
  const at = '2027-03-10T05:00:00.000Z';
  const d = limitMessage('daily_cap', { availableAt: at });
  const w = limitMessage('weekly_cap', { availableAt: at });
  const season = limitMessage('season_cap', {});
  assert.match(d, /Wed, Mar 10, 12:00 AM EST/);
  assert.match(w, /rolling/);
  assert.match(w, /Wed, Mar 10/);
  assert.match(season, /fair-use/);
  for (const m of [d, w, season]) assert.match(m, /didn't use up a grading/);
  assert.match(limitMessage('weekly_cap', {}), /within 7 days/, 'still sensible without a time');
});

test('public copy matches the caps: headline 10/day + 40/week, 250 only in Terms/FAQ, nothing contradicts', async () => {
  const get = async (p) => (await s.req('GET', p)).text;
  const landing = await get('/');
  const terms = await get('/terms');
  assert.ok(landing.includes('Up to 10 gradings a day, 40 a week'), 'pricing headline');
  assert.ok(landing.includes('up to 10 gradings a day, 40 in any 7 days, and 250 for the whole season'), 'FAQ');
  assert.ok(terms.includes('id="fair-use"'));
  assert.ok(terms.includes('up to 10 gradings per day (the day resets at midnight US Eastern time), 40 gradings in any rolling 7-day period, and 250 gradings in total per Pass'));
  assert.ok(terms.includes('count toward the 250-grading total'));
  const pricingCard = landing.slice(landing.indexOf('s-plan-hot'), landing.indexOf('id="faq"'));
  assert.ok(!pricingCard.includes('250'), 'the season cap is not headlined on the pricing card');
  const pages = ['/', '/terms', '/refund', '/privacy', '/ap-leq-grader', '/guides/ap-dbq-practice', '/guides/ap-leq-practice', '/guides/ap-saq-practice'];
  for (const p of pages) {
    const html = await get(p);
    assert.ok(!/\{\{[A-Z_]+\}\}/.test(html), `${p}: no unfilled placeholders`);
    for (const stale of [/gradings\s*(<b>)?\s*every day/i, /cap of \d+ gradings (a|per) day/i, /gradings\/day/i]) assert.ok(!stale.test(html), `${p}: stale daily-only wording ${stale}`);
  }
  const refund = await get('/refund');
  assert.ok(refund.includes('14 days') && refund.includes('10 or fewer'), 'refund policy unchanged');
});
