// Test harness: an in-memory database + mock AI + the real Express app on a random port.
// Env must be set before the server modules are imported (they read it at load time).
// Set TEST_DATABASE_URL to run the same tests on a real Postgres (e.g. a Neon branch): each test file then
// gets its own throwaway schema, which is dropped afterwards. Nothing outside that schema is touched.
import crypto from 'node:crypto';

export const WEBHOOK_SECRET = `whsec_${Buffer.from('test-webhook-secret-0123456789abcdef').toString('base64')}`;

process.env.MOCK_AI = 'on';
process.env.MOCK_AI_FAST = 'on';
delete process.env.ANTHROPIC_API_KEY;
delete process.env.DATABASE_URL;
delete process.env.POLAR_ACCESS_TOKEN;
delete process.env.ADMIN_SECRET;
delete process.env.RESEND_API_KEY;
delete process.env.BREVO_API_KEY;
process.env.EMAIL_LOG = 'off';
process.env.AI_OVERLOAD_RETRY_DELAY_MS = '10';
delete process.env.ANTHROPIC_MODEL;
process.env.POLAR_WEBHOOK_SECRET = WEBHOOK_SECRET;
process.env.POLAR_PRODUCT_ID = 'prod_test';

const TEST_PG = process.env.TEST_DATABASE_URL || '';
const { createDb } = await import('../server/db.js');
const { migrate } = await import('../server/migrate.js');
const { createApp } = await import('../server/app.js');
const polar = await import('../server/payments/polar.js');
export const { config } = await import('../server/config.js');

const ESSAY = 'The Market Revolution transformed the American economy between 1800 and 1848 because canals and railroads connected farms to cities. '
  + 'Factories in New England drew young women into wage work, and commercial farming spread across the Old Northwest. '
  + 'These changes created a national market and new class divisions.';

export async function startServer() {
  let db, dropSchema = async () => {};
  if (TEST_PG) {
    const schema = `frq_test_${crypto.randomBytes(5).toString('hex')}`;
    const admin = await createDb({ url: TEST_PG });
    await admin.query(`CREATE SCHEMA ${schema}`);
    db = await createDb({ url: TEST_PG, schema });
    dropSchema = async () => { await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.close(); };
  } else {
    db = await createDb({ memory: true });
  }
  await migrate(db);
  const app = createApp({ db, jwtSecret: 'test-secret', limits: { auth: 10000, register: 10000, grade: 10000, generate: 10000, forgot: 10000 } });
  const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;

  async function req(method, path, { token, body, headers = {}, raw } = {}) {
    const h = { ...headers };
    if (token) h.Authorization = `Bearer ${token}`;
    if (body !== undefined && raw === undefined) h['Content-Type'] = 'application/json';
    const res = await fetch(base + path, { method, headers: h, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, json, text };
  }

  let n = 0;
  async function signup(opts = {}) {
    n += 1;
    const email = opts.email || `student${n}-${crypto.randomUUID().slice(0, 6)}@example.com`;
    const r = await req('POST', '/api/auth/register', { body: { name: `Student ${n}`, email, password: 'correct-horse-battery', ref: opts.ref } });
    if (r.status !== 200) throw new Error(`signup failed ${r.status} ${r.text}`);
    return { token: r.json.token, id: r.json.user.id, email };
  }

  /** Runs one grading. Returns { status, done, error } where done is the final stream message. */
  // Each call gets a slightly different essay by default, so tests that grade several times aren't
  // (correctly) stopped by the duplicate-submission check. Pass `response` to control the text exactly.
  let essays = 0;
  async function grade(token, { response = `${ESSAY} Practice essay number ${++essays}.` } = {}) {
    const prompt = { title: 'Test prompt', prompt: 'Evaluate the extent to which the Market Revolution changed the U.S. economy, 1800-1848.' };
    const r = await req('POST', '/api/grade', { token, body: { sectionId: 'leq', courseId: 'apush', unitId: 'any', prompt, response, mode: 'normal', timed: false } });
    if (r.status !== 200) return { status: r.status, json: r.json };
    const lines = r.text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
    return { status: 200, done: lines.find((l) => l.t === 'done'), error: lines.find((l) => l.t === 'error') };
  }

  async function webhook(type, data, { id = `msg_${crypto.randomUUID()}`, secret = WEBHOOK_SECRET, ts = Math.floor(Date.now() / 1000) } = {}) {
    const body = JSON.stringify({ type, timestamp: new Date().toISOString(), data });
    const sig = polar.sign(polar.candidateKeys(secret)[0], id, String(ts), body);
    return req('POST', '/api/webhooks/polar', {
      raw: body,
      headers: { 'Content-Type': 'application/json', 'webhook-id': id, 'webhook-timestamp': String(ts), 'webhook-signature': `v1,${sig}` },
    });
  }

  const order = (user, overrides = {}) => ({
    id: `ord_${crypto.randomUUID().slice(0, 8)}`, status: 'paid', total_amount: 2499, net_amount: 2499, refunded_amount: 0, currency: 'usd',
    product_id: 'prod_test', metadata: { user_id: user.id }, customer: { id: 'cus_1', email: user.email, external_id: user.id }, ...overrides,
  });

  const me = async (token) => (await req('GET', '/api/me', { token })).json;
  const close = async () => { await new Promise((r) => server.close(r)); await db.close(); await dropSchema(); };

  return { db, base, req, signup, grade, webhook, order, me, close };
}
