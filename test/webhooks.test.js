// Payment webhooks: signature verification, idempotency, purchase → pass, refund → downgrade, ordering edge cases.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';

let s;
before(async () => { s = await startServer(); });
after(async () => { await s.close(); });

const plan = async (u) => (await s.me(u.token)).usage.plan;
const payments = async (u) => (await s.db.query('SELECT status, amount_cents, refunded_cents FROM payments WHERE user_id = $1', [u.id])).rows;

test('rejects bad signatures, missing headers and stale timestamps', async () => {
  const u = await s.signup();
  const wrong = await s.webhook('order.paid', s.order(u), { secret: 'whsec_d3Jvbmctc2VjcmV0' });
  assert.equal(wrong.status, 401);
  const stale = await s.webhook('order.paid', s.order(u), { ts: Math.floor(Date.now() / 1000) - 3600 });
  assert.equal(stale.status, 400);
  const missing = await s.req('POST', '/api/webhooks/polar', { raw: '{}', headers: { 'Content-Type': 'application/json' } });
  assert.equal(missing.status, 400);
  assert.equal(await plan(u), 'free');
  assert.equal((await payments(u)).length, 0);
});

test('order.paid grants the pass; re-delivery of the same event is a no-op', async () => {
  const u = await s.signup();
  const data = s.order(u);
  const first = await s.webhook('order.paid', data, { id: 'evt_same' });
  assert.equal(first.status, 200);
  assert.equal(first.json.outcome, 'upgraded');
  assert.equal(await plan(u), 'pass');
  const again = await s.webhook('order.paid', data, { id: 'evt_same' });
  assert.equal(again.status, 200);
  assert.equal(again.json.outcome, 'duplicate');
  // Same order under a new event id must not create a second payment either.
  await s.webhook('order.paid', data);
  const p = await payments(u);
  assert.equal(p.length, 1);
  assert.equal(p[0].amount_cents, 2499);
  const { rows } = await s.db.query(`SELECT COUNT(*)::int AS n FROM events WHERE user_id = $1 AND type = 'purchase_completed'`, [u.id]);
  assert.ok(rows[0].n >= 1);
});

test('matches the buyer by email when metadata is missing', async () => {
  const u = await s.signup();
  await s.webhook('order.paid', s.order(u, { metadata: {}, customer: { id: 'c', email: u.email, external_id: null } }));
  assert.equal(await plan(u), 'pass');
});

test('ignores orders for other products and unknown event types', async () => {
  const u = await s.signup();
  const other = await s.webhook('order.paid', s.order(u, { product_id: 'prod_other' }));
  assert.equal(other.status, 200);
  assert.equal(await plan(u), 'free');
  const unknown = await s.webhook('checkout.updated', { id: 'chk_1' });
  assert.equal(unknown.status, 200);
  assert.equal(unknown.json.outcome, 'ignored');
});

test('a full refund removes access; a partial refund keeps it', async () => {
  const full = await s.signup();
  const o1 = s.order(full);
  await s.webhook('order.paid', o1);
  const r1 = await s.webhook('order.refunded', { ...o1, status: 'refunded', refunded_amount: 2499 });
  assert.equal(r1.json.outcome, 'refunded_downgraded');
  assert.equal(await plan(full), 'free');
  assert.equal((await payments(full))[0].status, 'refunded');

  const partial = await s.signup();
  const o2 = s.order(partial);
  await s.webhook('order.paid', o2);
  await s.webhook('order.refunded', { ...o2, status: 'partially_refunded', refunded_amount: 500 });
  assert.equal(await plan(partial), 'pass');
});

test('a refund that arrives before the payment never grants access', async () => {
  const u = await s.signup();
  const o = s.order(u);
  await s.webhook('order.refunded', { ...o, status: 'refunded', refunded_amount: 2499 });
  const late = await s.webhook('order.paid', o);
  assert.equal(late.json.outcome, 'skipped_refunded');
  assert.equal(await plan(u), 'free');
});

test('full flow: 3 free → paywall → purchase → daily cap → refund → back to paywall', async () => {
  const u = await s.signup();
  for (let i = 0; i < 3; i++) assert.ok((await s.grade(u.token)).done);
  assert.equal((await s.grade(u.token)).status, 402);
  const o = s.order(u);
  await s.webhook('order.paid', o);
  const me = await s.me(u.token);
  assert.equal(me.usage.plan, 'pass');
  for (let i = 0; i < me.usage.dailyCap; i++) assert.ok((await s.grade(u.token)).done);
  assert.equal((await s.grade(u.token)).status, 429);
  await s.webhook('order.refunded', { ...o, status: 'refunded', refunded_amount: 2499 });
  const blocked = await s.grade(u.token);
  assert.equal(blocked.status, 402);
  assert.equal(blocked.json.code, 'free_limit');
});
