// Password reset: no account enumeration, single-use expiring tokens stored hashed, old sessions logged out.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';
import { outbox } from '../server/email.js';
import { sha } from '../server/util.js';

let s;
before(async () => { s = await startServer(); });
after(async () => { await s.close(); });

const waitForMail = async (to, after = 0) => {
  for (let i = 0; i < 100; i++) {
    const m = outbox.filter((x) => x.to === to);
    if (m.length > after) return m[m.length - 1];
    await new Promise((r) => setTimeout(r, 20));
  }
  return null;
};
const tokenFrom = (mail) => /#\/reset\?token=([A-Za-z0-9_-]+)/.exec(mail.text)?.[1];
const login = (email, password) => s.req('POST', '/api/auth/login', { body: { email, password } });

test('forgot: same answer for unknown and known emails; only real accounts get mail', async () => {
  const before = outbox.length;
  const unknown = await s.req('POST', '/api/auth/forgot', { body: { email: 'nobody-here@example.com' } });
  const u = await s.signup();
  const known = await s.req('POST', '/api/auth/forgot', { body: { email: u.email } });
  assert.equal(unknown.status, 200);
  assert.equal(known.status, 200);
  assert.deepEqual(unknown.json, known.json);
  const mail = await waitForMail(u.email);
  assert.ok(mail, 'reset email sent');
  assert.equal(outbox.slice(before).filter((m) => m.to === 'nobody-here@example.com').length, 0);
  const bad = await s.req('POST', '/api/auth/forgot', { body: { email: 'not-an-email' } });
  assert.equal(bad.status, 400);
});

test('reset: token works once, stored only as a hash, logs out old sessions, new password works', async () => {
  const u = await s.signup();
  await s.req('POST', '/api/auth/forgot', { body: { email: u.email } });
  const token = tokenFrom(await waitForMail(u.email));
  assert.ok(token && token.length >= 40);

  const { rows } = await s.db.query('SELECT token_hash FROM password_resets WHERE user_id = $1', [u.id]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].token_hash, sha(token));
  assert.notEqual(rows[0].token_hash, token);

  assert.equal((await s.req('GET', '/api/me', { token: u.token })).status, 200);
  const short = await s.req('POST', '/api/auth/reset', { body: { token, password: 'short' } });
  assert.equal(short.status, 400);

  const r = await s.req('POST', '/api/auth/reset', { body: { token, password: 'a-brand-new-password' } });
  assert.equal(r.status, 200);
  assert.ok(r.json.token, 'logged in with a fresh session');
  assert.equal((await s.req('GET', '/api/me', { token: u.token })).status, 401, 'old session is logged out');
  assert.equal((await s.req('GET', '/api/me', { token: r.json.token })).status, 200);

  assert.equal((await login(u.email, 'correct-horse-battery')).status, 401, 'old password rejected');
  assert.equal((await login(u.email, 'a-brand-new-password')).status, 200, 'new password works');

  const again = await s.req('POST', '/api/auth/reset', { body: { token, password: 'yet-another-password' } });
  assert.equal(again.status, 400);
  assert.equal(again.json.code, 'reset_invalid');
});

test('reset: expired and made-up tokens are rejected; a new link voids older ones once used', async () => {
  const u = await s.signup();
  await s.req('POST', '/api/auth/forgot', { body: { email: u.email } });
  const t1 = tokenFrom(await waitForMail(u.email));
  await s.req('POST', '/api/auth/forgot', { body: { email: u.email } });
  const t2 = tokenFrom(await waitForMail(u.email, 1));
  assert.notEqual(t1, t2);

  await s.db.query("UPDATE password_resets SET expires_at = now() - interval '1 minute' WHERE token_hash = $1", [sha(t1)]);
  const expired = await s.req('POST', '/api/auth/reset', { body: { token: t1, password: 'new-password-123' } });
  assert.equal(expired.status, 400);

  const fake = await s.req('POST', '/api/auth/reset', { body: { token: 'x'.repeat(43), password: 'new-password-123' } });
  assert.equal(fake.status, 400);

  assert.equal((await s.req('POST', '/api/auth/reset', { body: { token: t2, password: 'new-password-123' } })).status, 200);
  const { rows } = await s.db.query('SELECT COUNT(*)::int AS n FROM password_resets WHERE user_id = $1 AND used_at IS NULL', [u.id]);
  assert.equal(rows[0].n, 0);
});

test('forgot: at most 3 emails per account per hour; disabled accounts get none', async () => {
  const u = await s.signup();
  for (let i = 0; i < 5; i++) assert.equal((await s.req('POST', '/api/auth/forgot', { body: { email: u.email } })).status, 200);
  await waitForMail(u.email, 2);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(outbox.filter((m) => m.to === u.email).length, 3);

  const d = await s.signup();
  await s.db.query('UPDATE users SET disabled_at = now() WHERE id = $1', [d.id]);
  await s.req('POST', '/api/auth/forgot', { body: { email: d.email } });
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(outbox.filter((m) => m.to === d.email).length, 0);
});

test('sessions from before this change (no tv claim) still work', async () => {
  const { default: jwt } = await import('jsonwebtoken');
  const u = await s.signup();
  const legacy = jwt.sign({ sub: u.id }, 'test-secret', { expiresIn: '1h' });
  assert.equal((await s.req('GET', '/api/me', { token: legacy })).status, 200);
});
