// Admin access control, audit logging and admin actions.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, config } from './helpers.js';

let s, admin, student;
before(async () => {
  s = await startServer();
  admin = await s.signup();
  await s.db.query('UPDATE users SET is_admin = true WHERE id = $1', [admin.id]);
  student = await s.signup();
  await s.grade(student.token);
});
after(async () => { await s.close(); });

const ADMIN_PATHS = ['/api/admin/me', '/api/admin/stats', '/api/admin/users', '/api/admin/users.csv', '/api/admin/audit'];

test('guests and normal users get a plain 404 on every admin route', async () => {
  for (const p of ADMIN_PATHS) {
    assert.equal((await s.req('GET', p)).status, 404, `guest ${p}`);
    assert.equal((await s.req('GET', p, { token: student.token })).status, 404, `user ${p}`);
  }
  const act = await s.req('POST', `/api/admin/users/${student.id}/actions`, { token: student.token, body: { action: 'grant_pass' } });
  assert.equal(act.status, 404);
  assert.equal((await s.me(student.token)).usage.plan, 'free');
});

test('the /admin page itself contains no data', async () => {
  const r = await s.req('GET', '/admin');
  assert.equal(r.status, 200);
  assert.ok(!r.text.includes(student.email));
  assert.match(r.text, /noindex/);
});

test('admins can read stats, users, CSV and user detail without password hashes', async () => {
  const stats = await s.req('GET', '/api/admin/stats', { token: admin.token });
  assert.equal(stats.status, 200);
  assert.ok(stats.json.users.total >= 2);
  assert.ok(stats.json.gradings.total >= 1);
  assert.equal(stats.json.funnel.length, 6);

  const users = await s.req('GET', `/api/admin/users?q=${encodeURIComponent(student.email)}`, { token: admin.token });
  assert.equal(users.json.total, 1);
  assert.equal(users.json.users[0].gradings, 1);

  const csv = await s.req('GET', '/api/admin/users.csv', { token: admin.token });
  assert.equal(csv.status, 200);
  assert.match(csv.text, /^email,name,signup_date/);

  const detail = await s.req('GET', `/api/admin/users/${student.id}`, { token: admin.token });
  assert.equal(detail.status, 200);
  assert.ok(!/password|\$2[aby]\$/.test(detail.text), 'no password hashes in admin responses');
  const tl = await s.req('GET', `/api/admin/users/${student.id}/timeline`, { token: admin.token });
  const graded = tl.json.items.find((i) => i.type === 'grading_ok');
  assert.ok(graded?.meta.attemptId);
  const att = await s.req('GET', `/api/admin/attempts/${graded.meta.attemptId}`, { token: admin.token });
  assert.equal(att.status, 200);
  assert.ok(att.json.attempt.grade);

  const { rows } = await s.db.query('SELECT action FROM admin_audit WHERE admin_id = $1', [admin.id]);
  const actions = rows.map((r) => r.action);
  for (const a of ['view_stats', 'export_users_csv', 'view_user', 'view_submission']) assert.ok(actions.includes(a), `audited ${a}`);
});

test('admin actions change the account and are audited', async () => {
  const post = (action, extra = {}) => s.req('POST', `/api/admin/users/${student.id}/actions`, { token: admin.token, body: { action, ...extra } });
  assert.equal((await post('grant_pass', { note: 'test' })).status, 200);
  assert.equal((await s.me(student.token)).usage.plan, 'pass');
  assert.equal((await post('revoke_pass')).status, 200);
  assert.equal((await s.me(student.token)).usage.plan, 'free');
  await post('add_bonus', { amount: 5 });
  assert.equal((await s.me(student.token)).usage.bonusCredits, 5);
  await post('remove_bonus', { amount: 2 });
  assert.equal((await s.me(student.token)).usage.bonusCredits, 3);
  await post('reset_usage');
  assert.equal((await s.me(student.token)).usage.freeLeft, 3);
  await post('disable');
  assert.equal((await s.req('GET', '/api/me', { token: student.token })).status, 401);
  await post('enable');
  assert.equal((await s.req('GET', '/api/me', { token: student.token })).status, 200);
  assert.equal((await post('disable_everyone')).status, 400);
  const selfDisable = await s.req('POST', `/api/admin/users/${admin.id}/actions`, { token: admin.token, body: { action: 'disable' } });
  assert.equal(selfDisable.status, 400);
  const { rows } = await s.db.query('SELECT action FROM admin_audit WHERE target_user_id = $1', [student.id]);
  for (const a of ['grant_pass', 'revoke_pass', 'add_bonus', 'remove_bonus', 'reset_usage', 'disable', 'enable']) {
    assert.ok(rows.some((r) => r.action === a), `audited ${a}`);
  }
});

test('ADMIN_SECRET adds a second factor', async () => {
  config.adminSecret = 'second-factor-key';
  try {
    const noKey = await s.req('GET', '/api/admin/me', { token: admin.token });
    assert.equal(noKey.status, 401);
    assert.equal(noKey.json.code, 'admin_secret');
    const badKey = await s.req('GET', '/api/admin/me', { token: admin.token, headers: { 'x-admin-secret': 'nope' } });
    assert.equal(badKey.status, 401);
    const ok = await s.req('GET', '/api/admin/me', { token: admin.token, headers: { 'x-admin-secret': 'second-factor-key' } });
    assert.equal(ok.status, 200);
    // A non-admin with the right key still sees nothing.
    const user = await s.req('GET', '/api/admin/me', { token: student.token, headers: { 'x-admin-secret': 'second-factor-key' } });
    assert.equal(user.status, 404);
  } finally {
    config.adminSecret = '';
  }
});

test('deleting a user requires the exact email and removes their data', async () => {
  const victim = await s.signup();
  await s.grade(victim.token);
  const wrong = await s.req('DELETE', `/api/admin/users/${victim.id}`, { token: admin.token, body: { confirmEmail: 'someone@else.com' } });
  assert.equal(wrong.status, 400);
  const ok = await s.req('DELETE', `/api/admin/users/${victim.id}`, { token: admin.token, body: { confirmEmail: victim.email } });
  assert.equal(ok.status, 200);
  for (const t of ['users WHERE id', 'attempts WHERE user_id', 'usage_ledger WHERE user_id', 'events WHERE user_id']) {
    const { rows } = await s.db.query(`SELECT COUNT(*)::int AS n FROM ${t} = $1`, [victim.id]);
    assert.equal(rows[0].n, 0, t);
  }
  const { rows } = await s.db.query(`SELECT details FROM admin_audit WHERE action = 'delete_user' AND target_user_id = $1`, [victim.id]);
  assert.equal(rows.length, 1);
  assert.ok(!JSON.stringify(rows[0].details).includes(victim.email), 'audit keeps no email');
});
