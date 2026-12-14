// Polar checkout creation, with Polar's API faked: no network, no real or sandbox calls.
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { config } from './helpers.js';
import { createCheckout } from '../server/payments/polar.js';

const realFetch = globalThis.fetch;
const realPolar = { ...config.polar };
const user = { id: '11111111-2222-4333-8444-555555555555', email: 'student@gmial.com' };
const urls = { successUrl: 'https://frq.example.test/app#/account?checkout=success', returnUrl: 'https://frq.example.test/app#/account' };
let calls;

/** Fakes Polar: each call takes the next [status, body] from `replies` and records the request body. */
function fakePolar(...replies) {
  calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    const [status, body] = replies.shift();
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  };
}

const emailRejected = [422, { error: 'RequestValidationError', detail: [{ type: 'value_error', loc: ['body', 'CheckoutProductsCreate', 'customer_email'],
  msg: `${user.email} is not a valid email address: The domain name gmial.com does not accept email.`, input: user.email }] }];

before(() => { Object.assign(config.polar, { accessToken: 'polar_test_token', productId: 'prod_test', server: 'sandbox' }); });
afterEach(() => { globalThis.fetch = realFetch; });
after(() => { Object.assign(config.polar, realPolar); });

test('normal checkout prefills the email and ties the order to the account', async () => {
  fakePolar([201, { id: 'chk_1', url: 'https://sandbox.polar.sh/checkout/chk_1' }]);
  const out = await createCheckout({ user, ...urls });
  assert.deepEqual(out, { url: 'https://sandbox.polar.sh/checkout/chk_1', id: 'chk_1' });
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /^https:\/\/sandbox-api\.polar\.sh\/v1\/checkouts\/$/);
  assert.equal(calls[0].body.customer_email, user.email);
  assert.equal(calls[0].body.external_customer_id, user.id);
  assert.deepEqual(calls[0].body.metadata, { user_id: user.id });
});

test('if Polar rejects the account email, retry once without it (buyer types an email on Polar)', async () => {
  fakePolar(emailRejected, [201, { id: 'chk_2', url: 'https://sandbox.polar.sh/checkout/chk_2' }]);
  const errors = [];
  const realError = console.error; const realWarn = console.warn;
  console.error = (...a) => errors.push(a.join(' ')); console.warn = () => {};
  try {
    const out = await createCheckout({ user, ...urls });
    assert.equal(out.id, 'chk_2');
  } finally { console.error = realError; console.warn = realWarn; }
  assert.equal(calls.length, 2);
  assert.equal(calls[1].body.customer_email, undefined, 'no email on the retry');
  assert.equal(calls[1].body.external_customer_id, user.id, 'still tied to the account, so the webhook finds it');
  assert.deepEqual(calls[1].body.metadata, { user_id: user.id });
  assert.equal(errors.length, 0);
});

test('other Polar errors are not retried, and the logged error never contains the email', async () => {
  fakePolar([401, { error: 'Unauthorized', detail: 'bad token' }]);
  const logged = [];
  const realError = console.error;
  console.error = (...a) => logged.push(a.join(' '));
  try {
    await assert.rejects(createCheckout({ user, ...urls }), (e) => e.status === 502 && /Could not start checkout/.test(e.message));
  } finally { console.error = realError; }
  assert.equal(calls.length, 1);
  assert.match(logged.join('\n'), /checkout failed 401/);

  // A rejected email followed by another failure: one retry only, and the email is redacted from the log.
  fakePolar(emailRejected, emailRejected);
  logged.length = 0;
  const realWarn = console.warn; console.error = (...a) => logged.push(a.join(' ')); console.warn = () => {};
  try {
    await assert.rejects(createCheckout({ user, ...urls }));
  } finally { console.error = realError; console.warn = realWarn; }
  assert.equal(calls.length, 2, 'retried once, not in a loop');
  assert.ok(!logged.join('\n').includes(user.email));
  assert.match(logged.join('\n'), /<email>/);
});
