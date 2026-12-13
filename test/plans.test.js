// Plan gating and usage counting: free limit, failed gradings, concurrency, daily cap, bonus credits, referrals.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, config } from './helpers.js';
import { grantPass } from '../server/billing.js';

let s;
before(async () => { s = await startServer(); });
after(async () => { await s.close(); });

test('guests cannot grade or generate', async () => {
  const g = await s.grade(null);
  assert.equal(g.status, 401);
  const r = await s.req('POST', '/api/generate', { body: { sectionId: 'leq', courseId: 'apush' } });
  assert.equal(r.status, 401);
});

test('free plan: 3 gradings, then a 402 paywall with usage, checked server-side', async () => {
  const u = await s.signup();
  let me = await s.me(u.token);
  assert.equal(me.usage.plan, 'free');
  assert.equal(me.usage.gradingsLeft, 3);
  for (let i = 1; i <= 3; i++) {
    const g = await s.grade(u.token);
    assert.equal(g.status, 200);
    assert.ok(g.done, `grading ${i} should finish`);
    assert.equal(g.done.usage.freeLeft, 3 - i);
  }
  const blocked = await s.grade(u.token);
  assert.equal(blocked.status, 402);
  assert.equal(blocked.json.code, 'free_limit');
  assert.equal(blocked.json.usage.gradingsLeft, 0);
  me = await s.me(u.token);
  assert.equal(me.usage.canGrade, false);
  assert.equal(me.usage.reason, 'free_limit');
  const { rows } = await s.db.query(`SELECT COUNT(*)::int AS n FROM events WHERE user_id = $1 AND type = 'paywall_shown'`, [u.id]);
  assert.equal(rows[0].n, 1);
  // Generating new prompts is also closed once nothing is left to grade with.
  const gen = await s.req('POST', '/api/generate', { token: u.token, body: { sectionId: 'leq', courseId: 'apush' } });
  assert.equal(gen.status, 402);
});

test('cost and tokens are recorded per grading', async () => {
  const u = await s.signup();
  await s.grade(u.token);
  const { rows } = await s.db.query(`SELECT status, input_tokens, output_tokens, cost_usd, score, max_score, attempt_id FROM usage_ledger WHERE user_id = $1 AND kind = 'grade'`, [u.id]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'ok');
  assert.ok(rows[0].input_tokens > 0 && rows[0].output_tokens > 0);
  assert.ok(Number(rows[0].cost_usd) > 0);
  assert.ok(rows[0].attempt_id);
});

test('a failed grading does not use up a free grading', async () => {
  const u = await s.signup();
  const g = await s.grade(u.token, { response: 'This answer contains MOCK_FAIL so the mock AI throws an error.' });
  assert.equal(g.status, 200);
  assert.ok(g.error, 'stream should end with an error message');
  const me = await s.me(u.token);
  assert.equal(me.usage.freeLeft, 3);
  const { rows } = await s.db.query(`SELECT status FROM usage_ledger WHERE user_id = $1 AND kind = 'grade'`, [u.id]);
  assert.deepEqual(rows.map((r) => r.status), ['failed']);
});

test('deleting a graded attempt does not give the grading back', async () => {
  const u = await s.signup();
  const g = await s.grade(u.token);
  const del = await s.req('DELETE', `/api/attempts/${g.done.attempt.id}`, { token: u.token });
  assert.equal(del.status, 200);
  assert.equal((await s.me(u.token)).usage.freeLeft, 2);
});

test('parallel requests cannot overspend the free limit', async () => {
  const u = await s.signup();
  const results = await Promise.all(Array.from({ length: 6 }, () => s.grade(u.token)));
  const ok = results.filter((r) => r.status === 200 && r.done).length;
  const blocked = results.filter((r) => r.status === 402).length;
  assert.equal(ok, 3);
  assert.equal(blocked, 3);
});

test('pass holders get the daily fair-use cap (429), not the free limit', async () => {
  const u = await s.signup();
  for (let i = 0; i < 3; i++) await s.grade(u.token);
  await grantPass(s.db, u.id, { by: 'test' });
  const me = await s.me(u.token);
  assert.equal(me.usage.plan, 'pass');
  assert.equal(me.usage.leftToday, config.passDailyCap);
  for (let i = 0; i < config.passDailyCap; i++) {
    const g = await s.grade(u.token);
    assert.equal(g.status, 200, `pass grading ${i + 1}`);
  }
  const capped = await s.grade(u.token);
  assert.equal(capped.status, 429);
  assert.equal(capped.json.code, 'daily_cap');
  assert.ok(capped.json.usage.resetsAt);
});

test('an expired pass falls back to the free plan', async () => {
  const u = await s.signup();
  await s.db.query(`UPDATE users SET plan = 'pass', plan_expires_at = now() - interval '1 minute' WHERE id = $1`, [u.id]);
  const me = await s.me(u.token);
  assert.equal(me.usage.plan, 'free');
});

test('bonus credits are spent after the free allowance and refunded if grading fails', async () => {
  const u = await s.signup();
  for (let i = 0; i < 3; i++) await s.grade(u.token);
  await s.db.query('UPDATE users SET bonus_credits = 1 WHERE id = $1', [u.id]);
  const failed = await s.grade(u.token, { response: 'Another answer with MOCK_FAIL inside it to force an error.' });
  assert.ok(failed.error);
  assert.equal((await s.me(u.token)).usage.bonusCredits, 1, 'bonus refunded after failure');
  const ok = await s.grade(u.token);
  assert.ok(ok.done);
  assert.equal(ok.done.usage.bonusCredits, 0);
  assert.equal((await s.grade(u.token)).status, 402);
});

test('referral: both sides get the bonus once, after the friend\'s first grading', async () => {
  const a = await s.signup();
  const code = (await s.me(a.token)).referral.code;
  const b = await s.signup({ ref: code });
  assert.equal((await s.me(b.token)).usage.bonusCredits, 0, 'no reward on signup alone');
  await s.grade(b.token);
  assert.equal((await s.me(a.token)).usage.bonusCredits, config.referralBonus);
  assert.equal((await s.me(b.token)).usage.bonusCredits, config.referralBonus);
  await s.grade(b.token);
  assert.equal((await s.me(a.token)).usage.bonusCredits, config.referralBonus, 'rewarded only once');
  const meA = await s.me(a.token);
  assert.equal(meA.referral.signups, 1);
  assert.equal(meA.referral.rewarded, 1);
});

test('duplicate signups with gmail dot/plus tricks are rejected', async () => {
  await s.signup({ email: 'jane.doe@gmail.com' });
  const r = await s.req('POST', '/api/auth/register', { body: { name: 'J', email: 'janedoe+free@gmail.com', password: 'correct-horse-battery' } });
  assert.equal(r.status, 409);
});

test('disabled accounts are locked out', async () => {
  const u = await s.signup();
  await s.db.query('UPDATE users SET disabled_at = now() WHERE id = $1', [u.id]);
  assert.equal((await s.grade(u.token)).status, 401);
  const login = await s.req('POST', '/api/auth/login', { body: { email: u.email, password: 'correct-horse-battery' } });
  assert.equal(login.status, 403);
});
