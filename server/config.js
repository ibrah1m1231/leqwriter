// Central, env-driven configuration. Every value has a safe default; see .env.example.
const num = (v, d) => (v === undefined || v === '' || !Number.isFinite(Number(v)) ? d : Number(v));
const env = process.env;

export const config = {
  // Render sets RENDER=true on its services, so a missing NODE_ENV there still counts as production.
  isProduction: env.NODE_ENV === 'production' || env.RENDER === 'true',
  appUrl: (env.APP_URL || '').replace(/\/+$/, ''), // e.g. https://frqstudio.com — used for checkout return URLs and canonical links

  // ---- Plans ----
  freeGradings: num(env.FREE_GRADINGS, 3), // total per account (not per day)
  // Season Pass fair-use caps (owner decision 2026-12-13). All three apply; only successful (or in-progress) gradings count.
  passDailyCap: num(env.PASS_DAILY_CAP, 10), // per calendar day, resetting at midnight in DAILY_RESET_TZ
  passWeeklyCap: num(env.PASS_WEEKLY_CAP, 40), // per rolling 7 days (not a calendar week)
  passSeasonCap: num(env.PASS_SEASON_CAP, 250), // per Pass, from purchase until the Pass ends (May 31, 2027)
  passPriceCents: num(env.PASS_PRICE_CENTS, 2499), // display only — Polar holds the real price
  passName: env.PASS_NAME || 'Exam Season Pass',
  passExpiresAt: new Date(env.PASS_EXPIRES_AT || '2027-06-01T06:59:59Z'), // = end of May 31, 2027, US Pacific
  dailyResetTz: env.DAILY_RESET_TZ || 'America/New_York',
  generateLimitPerDay: num(env.GENERATE_LIMIT_PER_DAY, 25), // prompt generations per account per day (cost guard)

  // ---- Referrals ----
  referralBonus: num(env.REFERRAL_BONUS, 3), // bonus gradings for each side
  // Refund policy (owner decision 2026-12-13). Shown on /refund, /terms, the landing page and the paywall.
  refundDays: 14,
  refundMaxGradings: 10,
  referralMaxRewards: num(env.REFERRAL_MAX_REWARDS, 10), // max rewarded referrals per referrer (anti-farming)

  // ---- AI cost estimates (USD per million tokens) ----
  price: {
    input: num(env.AI_PRICE_INPUT_PER_MTOK, 4),
    output: num(env.AI_PRICE_OUTPUT_PER_MTOK, 20),
    cacheRead: num(env.AI_PRICE_CACHE_READ_PER_MTOK, 0.2),
    cacheWrite: num(env.AI_PRICE_CACHE_WRITE_PER_MTOK, 5),
  },
  // Payment-processor fee estimate for the margin calculation only
  feePct: num(env.PAYMENT_FEE_PCT, 5),
  feeFixedCents: num(env.PAYMENT_FEE_FIXED_CENTS, 50),

  // ---- Payments ----
  polar: {
    accessToken: env.POLAR_ACCESS_TOKEN || '',
    productId: env.POLAR_PRODUCT_ID || '',
    webhookSecret: env.POLAR_WEBHOOK_SECRET || '',
    server: env.POLAR_SERVER === 'production' ? 'production' : 'sandbox',
  },
  checkoutUrl: env.CHECKOUT_URL || '', // manual-mode fallback link (e.g. a Polar checkout link)

  // ---- Email (password resets) ----
  email: {
    resendKey: env.RESEND_API_KEY || '',
    brevoKey: env.BREVO_API_KEY || '',
    from: env.EMAIL_FROM || 'FRQ Studio <noreply@example.com>', // must be a sender your provider has verified
  },
  resetTokenMinutes: num(env.RESET_TOKEN_MINUTES, 60),
  supportEmail: env.SUPPORT_EMAIL || 'frq.studio.support@gmail.com', // legal pages, data requests, reset fallback
  // Effective date shown on Terms/Privacy/Refund. Empty = the day this server first ran against its database
  // (i.e. the deploy date), stored in app_meta. Set it (e.g. 2027-01-05) when you publish changed policies.
  legalEffectiveDate: env.LEGAL_EFFECTIVE_DATE || '',

  // ---- Admin ----
  adminSecret: env.ADMIN_SECRET || '', // optional second factor for /admin
};

export function polarConfigured() {
  return Boolean(config.polar.accessToken && config.polar.productId);
}

export function estimateCostUsd({ inputTokens = 0, outputTokens = 0, cacheReadTokens = 0, cacheWriteTokens = 0 }) {
  const p = config.price;
  return (inputTokens * p.input + outputTokens * p.output + cacheReadTokens * p.cacheRead + cacheWriteTokens * p.cacheWrite) / 1e6;
}
