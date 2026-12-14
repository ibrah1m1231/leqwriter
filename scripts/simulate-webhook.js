// Sends a correctly signed, Polar-shaped webhook to a server running on THIS machine, for testing without real money.
// It refuses to run against anything but localhost, and refuses when NODE_ENV or POLAR_SERVER say production,
// so a production webhook secret in your shell can never be used to grant a free pass on the live site.
//   npm run simulate-webhook -- paid     --email student@example.com
//   npm run simulate-webhook -- refunded --email student@example.com --order sim_1234
// Options: --url http://localhost:3000 (localhost only)  --order <id>  --amount 2499 (cents)  --partial  --event-id <id> (re-send to test idempotency)
// Needs POLAR_WEBHOOK_SECRET in the environment, the same value the running server uses.
import '../server/env.js';
import crypto from 'node:crypto';
import { args, fail } from './_cli.js';
import { sign, candidateKeys } from '../server/payments/polar.js';

const a = args();
const kind = a._[0];
const secret = process.env.POLAR_WEBHOOK_SECRET;
if (!secret) fail('Set POLAR_WEBHOOK_SECRET (the same value the server uses).');
if (!['paid', 'refunded'].includes(kind) || !a.email) {
  fail('Usage: npm run simulate-webhook -- paid|refunded --email user@example.com [--order id] [--amount 2499] [--partial] [--url http://localhost:3000]');
}

if (process.env.NODE_ENV === 'production') fail('Refusing to run: NODE_ENV is production. This script is for local testing only.');
if (String(process.env.POLAR_SERVER || '').toLowerCase() === 'production') {
  fail('Refusing to run: POLAR_SERVER is production. Use your sandbox webhook secret against a local server.');
}
// Deliberately ignores APP_URL, which may point at the live site.
const base = String(a.url || `http://localhost:${process.env.PORT || 3000}`).replace(/\/+$/, '');
let host;
try { host = new URL(base).hostname.replace(/^\[|\]$/g, '').toLowerCase(); } catch { fail(`Not a valid URL: ${base}`); }
if (!(host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1' || host === '::1')) {
  fail(`Refusing to send to ${host}: simulate-webhook only talks to a server on this machine (localhost, 127.0.0.1, ::1).`);
}
const url = `${base}/api/webhooks/polar`;
const orderId = a.order || `sim_${crypto.randomUUID().slice(0, 8)}`;
const amount = Number(a.amount || 2499);
const data = {
  id: orderId,
  status: kind === 'paid' ? 'paid' : a.partial ? 'partially_refunded' : 'refunded',
  total_amount: amount,
  net_amount: amount,
  refunded_amount: kind === 'refunded' ? (a.partial ? Math.round(amount / 2) : amount) : 0,
  currency: 'usd',
  product_id: process.env.POLAR_PRODUCT_ID || null,
  metadata: {},
  customer: { id: 'sim_customer', email: String(a.email).toLowerCase(), external_id: null },
};
const body = JSON.stringify({ type: kind === 'paid' ? 'order.paid' : 'order.refunded', timestamp: new Date().toISOString(), data });
const id = typeof a['event-id'] === 'string' ? a['event-id'] : `msg_${crypto.randomUUID()}`;
const ts = String(Math.floor(Date.now() / 1000));
const signature = `v1,${sign(candidateKeys(secret)[0], id, ts, body)}`;

const res = await fetch(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'webhook-id': id, 'webhook-timestamp': ts, 'webhook-signature': signature },
  body,
}).catch((e) => fail(`Could not reach ${url} (${e.cause?.code || e.message}). Is the local server running?`));
console.log(`${res.status} ${await res.text()}`);
console.log(`order: ${orderId} · event id: ${id}`);
if (kind === 'paid' && res.ok) console.log(`Refund it later with: npm run simulate-webhook -- refunded --email ${a.email} --order ${orderId}`);
