// Polar (polar.sh) adapter: checkout sessions + webhook verification/normalization.
// Polar is the merchant of record (handles sales tax/VAT). Nothing here touches card details.
import crypto from 'node:crypto';
import { config } from '../config.js';

const BASE = () => (config.polar.server === 'production' ? 'https://api.polar.sh' : 'https://sandbox-api.polar.sh');
const TOLERANCE_SEC = 5 * 60;

export const name = 'polar';

// Polar rejects a prefilled customer_email whose domain can't receive mail (a typo like gmial.com, or
// example.com) with a 422. The account is matched by external_customer_id / metadata.user_id, not by email,
// so we then retry once without prefilling it and the buyer types a working email on Polar's page.
const emailRejected = (status, body) => status === 422
  && Array.isArray(body?.detail) && body.detail.some((d) => Array.isArray(d?.loc) && d.loc.includes('customer_email'));

export async function createCheckout({ user, successUrl, returnUrl }) {
  const post = async (withEmail) => {
    const res = await fetch(`${BASE()}/v1/checkouts/`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.polar.accessToken}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        products: [config.polar.productId],
        ...(withEmail ? { customer_email: user.email } : {}),
        external_customer_id: user.id,
        metadata: { user_id: user.id },
        success_url: successUrl,
        return_url: returnUrl,
      }),
      signal: AbortSignal.timeout(15000),
    });
    return { status: res.status, ok: res.ok, body: await res.json().catch(() => ({})) };
  };
  let r = await post(true);
  if (emailRejected(r.status, r.body)) {
    console.warn('[polar] account email rejected by Polar; retrying checkout without prefilling it');
    r = await post(false);
  }
  if (!r.ok || !r.body.url) {
    // Log Polar's reason but not the buyer's email (it's echoed back in validation errors).
    console.error('[polar] checkout failed', r.status, JSON.stringify(r.body).replaceAll(user.email, '<email>').slice(0, 500));
    throw Object.assign(new Error('Could not start checkout. Please try again in a minute.'), { status: 502 });
  }
  return { url: r.body.url, id: r.body.id };
}

// Standard Webhooks signature: base64(HMAC-SHA256(key, `${id}.${timestamp}.${body}`)), header "v1,<sig> v1,<sig2>".
// Polar secrets created since Sept 2026 are standard (key = base64-decoded part after "whsec_");
// older ones use the UTF-8 bytes of the whole secret string. We accept either.
export function candidateKeys(secret) {
  const keys = [Buffer.from(secret, 'utf8')];
  const b64 = secret.startsWith('whsec_') ? secret.slice(6) : secret;
  if (/^[A-Za-z0-9+/=]+$/.test(b64)) keys.unshift(Buffer.from(b64, 'base64'));
  return keys;
}

export function sign(secretKey, id, timestamp, body) {
  return crypto.createHmac('sha256', secretKey).update(`${id}.${timestamp}.${body}`).digest('base64');
}

export function verifyWebhook(rawBody, headers, { now = Date.now() } = {}) {
  const secret = config.polar.webhookSecret;
  if (!secret) throw Object.assign(new Error('POLAR_WEBHOOK_SECRET is not set'), { status: 500 });
  const id = headers['webhook-id'], ts = headers['webhook-timestamp'], sigHeader = headers['webhook-signature'];
  if (!id || !ts || !sigHeader) throw Object.assign(new Error('missing signature headers'), { status: 400 });
  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum) || Math.abs(now / 1000 - tsNum) > TOLERANCE_SEC) throw Object.assign(new Error('timestamp outside tolerance'), { status: 400 });
  const body = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody);
  const given = String(sigHeader).split(' ').map((p) => p.split(',')).filter(([v]) => v === 'v1').map(([, s]) => Buffer.from(s || '', 'base64'));
  for (const key of candidateKeys(secret)) {
    const expected = Buffer.from(sign(key, id, ts, body), 'base64');
    if (given.some((g) => g.length === expected.length && crypto.timingSafeEqual(g, expected))) {
      return { eventId: String(id), payload: JSON.parse(body) };
    }
  }
  throw Object.assign(new Error('invalid signature'), { status: 401 });
}

/** Turns a Polar webhook payload into a provider-neutral billing event (or null to ignore). */
export function normalize(payload) {
  const type = payload?.type;
  const d = payload?.data || {};
  const common = { providerType: type, orderId: d.id ? String(d.id) : null };
  const who = {
    userId: d.metadata?.user_id || d.customer?.external_id || null,
    email: d.customer?.email || null,
    customerId: d.customer_id || d.customer?.id || null,
  };
  const ourProduct = !config.polar.productId || !d.product_id || d.product_id === config.polar.productId;
  switch (type) {
    case 'order.paid':
      if (!ourProduct) return null;
      return { ...common, ...who, kind: 'purchase', amountCents: Number(d.net_amount ?? d.total_amount ?? 0), currency: d.currency || 'usd' };
    case 'order.refunded':
      if (!ourProduct) return null;
      return {
        ...common, ...who,
        kind: d.status === 'partially_refunded' ? 'partial_refund' : 'refund',
        refundedCents: Number(d.refunded_amount ?? 0),
      };
    case 'subscription.revoked': // only relevant if a subscription product is ever added
      return { ...common, ...who, orderId: null, kind: 'revoke' };
    default:
      return null; // order.created, refund.*, checkout.*, subscription.canceled (ends at period end), etc.
  }
}
