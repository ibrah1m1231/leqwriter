// Payment-provider facade. The rest of the app only calls these functions, so swapping Polar for another
// provider means writing one adapter with the same shape as ./polar.js (createCheckout, verifyWebhook, normalize).
import { config, polarConfigured } from '../config.js';
import { applyBillingEvent } from '../billing.js';
import * as polar from './polar.js';

const providers = { polar };

/** 'polar' when fully configured, otherwise 'manual' (buy button → CHECKOUT_URL, admin grants the pass). */
export function activeProvider() {
  return polarConfigured() ? 'polar' : 'manual';
}

export function paymentsInfo() {
  const provider = activeProvider();
  const seasonOver = Date.now() > config.passExpiresAt.getTime();
  return {
    provider,
    available: !seasonOver && (provider === 'polar' || Boolean(config.checkoutUrl)),
    seasonOver,
    priceCents: config.passPriceCents,
    passName: config.passName,
    passExpiresAt: config.passExpiresAt.toISOString(),
  };
}

export async function startCheckout(user, baseUrl) {
  const info = paymentsInfo();
  if (info.seasonOver) throw Object.assign(new Error('The Season Pass for this exam season has ended.'), { status: 410 });
  if (info.provider === 'polar') {
    return polar.createCheckout({
      user,
      successUrl: `${baseUrl}/app#/account?checkout=success&checkout_id={CHECKOUT_ID}`,
      returnUrl: `${baseUrl}/app#/account`,
    });
  }
  if (config.checkoutUrl) return { url: config.checkoutUrl, manual: true };
  throw Object.assign(new Error('Payments are not set up yet. Please check back soon.'), { status: 503 });
}

export async function handleWebhook(db, providerName, rawBody, headers) {
  const p = providers[providerName];
  if (!p) throw Object.assign(new Error('unknown provider'), { status: 404 });
  const { eventId, payload } = p.verifyWebhook(rawBody, headers);
  const evt = p.normalize(payload);
  return applyBillingEvent(db, p.name, eventId, evt);
}
