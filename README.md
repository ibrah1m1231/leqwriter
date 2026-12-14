# FRQ Studio

AP free-response practice with instant AI grading against College Board-style rubrics.
Not affiliated with or endorsed by College Board. Scores are estimates.

- **20 question types across 18 AP courses:** LEQ, DBQ, SAQ (History), AAQ and EBQ (Psych), the Gov FRQs, HuG and Econ FRQs, Lang and Lit essays, and Science, Math/Stats and CSA FRQs.
- **Guided mode** (structure template, hints, rubric beside the editor) or **normal mode** (just the prompt and the clock), with real exam timing.
- **Streaming grading:** score, criterion-by-criterion breakdown, annotations on the original, a word-level diff against an upgraded version, and the upgraded essay.
- **Plans:** 3 free gradings per account, then the one-time **Exam Season Pass** ($24.99, through May 31, 2027, fair use: 10 gradings a day, 40 per rolling 7 days, 250 per season). Everything is enforced on the server.
- **Private admin dashboard** at `/admin`: users, per-user activity, revenue, funnel, API cost and margin, and an audit log.

## Run locally

```bash
npm install
MOCK_AI=on npm start          # placeholder AI, no key, no cost (local only)
# or put ANTHROPIC_API_KEY=... in .env and run: npm start
```

Open http://localhost:3000. With no `DATABASE_URL`, data goes to an embedded Postgres in `./data/pglite`, which needs no setup.
All settings are documented in [`.env.example`](.env.example). Copy it to `.env`: `npm start` and the npm scripts load `.env` automatically (real environment variables win). The tests never read it.

## Scripts

| Command | What it does |
| --- | --- |
| `npm start` | Runs the server. Applies the database migration first (idempotent). |
| `npm test` | Runs the automated tests (in-memory DB, mock AI): plan gating, usage counting, webhooks, admin access, password reset. |
| `npm run test:pg` | Runs the same tests on a real Postgres (`TEST_DATABASE_URL`), each file in a throwaway schema that is dropped afterwards. |
| `npm run migrate` | Runs the migration by hand. Safe to repeat. |
| `npm run copy-db` | Copies `users` + `attempts` from `SOURCE_DATABASE_URL` to `TARGET_DATABASE_URL` (e.g. Render → Neon) without pg_dump. Dry run by default (counts only); add `-- --write` to copy and verify. Safe to re-run; never prints the connection strings. |
| `npm run make-admin -- you@example.com` | Makes an existing account an admin. Add `--remove` to undo. |
| `npm run grant-pass -- student@example.com [--amount 24.99]` | Grants the Season Pass by hand. Add `--revoke` to take it away. |
| `npm run simulate-webhook -- paid --email student@example.com` | Sends a signed, Polar-shaped webhook to a server on localhost (needs `POLAR_WEBHOOK_SECRET`). Refuses any other host, and refuses when `NODE_ENV` or `POLAR_SERVER` is `production`. |

The scripts use the same database as the server: `DATABASE_URL` when it's set, otherwise `./data/pglite`.
- **Production:** run them from your own computer with `DATABASE_URL` set to the database's *External* URL from Render. Render Shell works too, but only on paid instances.
- **Locally:** the embedded database allows one process at a time, so stop the server before you run a script.

## Deploy on Render

1. In Render, go to **New + → Blueprint** and select the repo. `render.yaml` creates the web service, a Postgres database and a random `JWT_SECRET`.
2. Set the secrets marked `sync: false`: `ANTHROPIC_API_KEY`, `APP_URL`, and the `POLAR_*` values (plus `ADMIN_SECRET` if you want one).
3. Deploy. The health check is at `/api/health`.

**Notes**
- Render's free Postgres expires after a limited period. Before real customers arrive, either upgrade it to a paid instance or point `DATABASE_URL` at a free Neon or Supabase database.
- Free web services sleep when idle, so the first request after a pause can take up to a minute.

## AI grading

All AI calls run on the server (`server/ai.js`) through the official Anthropic SDK. Browsers never talk to an AI provider and never see the key.
- **Settings:** `ANTHROPIC_API_KEY` (required) and `ANTHROPIC_MODEL` (optional, default `claude-opus-5-5`). Prompts, rubric rules and output schemas are in `server/prompts.js` and aren't served to browsers.
- **Output:** structured JSON output, then strict validation (`validateGrade`). A malformed or cut-off result is a retryable error, and the grading isn't counted.
- **Timeouts and retries:** each request times out after `ANTHROPIC_TIMEOUT_MS` (180 s). The SDK's own retries are off. A request is retried once, and only after an HTTP 529 "overloaded" that arrived before any output, so nothing can be billed or counted twice.
- **Errors:** users see "busy" or "temporarily unavailable". The real cause (status, error type, request id, hints like "out of credits") goes to the server log only.
- **Missing key:** grading and prompt requests return 503 before any allowance is reserved, and the problem is logged. There is no fallback AI.
- **Cost:** input, output and cache tokens, the model and the estimated cost of every call go to `usage_ledger`. Prices are set by `AI_PRICE_*` in `.env.example`.

## Password reset

"Forgot your password?" in the login box emails a link to `/app#/reset?token=…`.
- The token is 32 random bytes, works once and expires after `RESET_TOKEN_MINUTES` (60). Only its SHA-256 is stored.
- The token sits in the URL fragment, so browsers never send it to the server logs or in a Referer header.
- `/api/auth/forgot` gives the same answer whether or not the email has an account, and sends the email in the background. It allows 5 requests per 15 minutes per IP and 3 emails per account per hour.
- Resetting bumps the user's `token_version`, which logs out every existing session.
- **Email:** set `RESEND_API_KEY` or `BREVO_API_KEY` plus `EMAIL_FROM`. Without one, development prints the link to the server log, and production asks people to contact `SUPPORT_EMAIL`.

## Payments (Polar)

Polar is the merchant of record, so it handles card data, sales tax and VAT. This app never sees card details.

- **Checkout:** `POST /api/checkout` creates a Polar checkout tied to the logged-in account. It passes the user id as metadata and `external_customer_id`, and returns the user to `/app#/account?checkout=success`.
- **Webhook:** `POST /api/webhooks/polar` verifies the Standard Webhooks signature against the raw body, with a 5-minute timestamp tolerance. Each event id is processed once (`processed_webhooks`).
  - `order.paid` grants the pass.
  - A full `order.refunded` removes it, unless another paid order exists. A partial refund keeps access.
  - Unknown events are acknowledged and ignored.
- **Manual fallback:** without Polar keys, the Buy button opens `CHECKOUT_URL` if it's set. You then grant access from `/admin` or with `npm run grant-pass`.
- **Swapping providers:** write an adapter like `server/payments/polar.js` (`createCheckout`, `verifyWebhook`, `normalize`) and register it in `server/payments/index.js`.

## Project layout

```
server.js                 Starts the app: DB → migration → Express
server/app.js             Routes: auth, me/usage, generate, grade (NDJSON stream), history, checkout, webhooks
server/config.js          All env-driven settings and limits
server/usage.js           Plan + usage logic (free total, day/week/season caps, bonus credits, reservations, referrals)
server/billing.js         Applies purchase/refund events idempotently; manual grant/revoke
server/payments/          Provider facade + Polar adapter
server/admin.js           /api/admin/* (admin-only, audited)
server/events.js          Server-side event tracking
server/migrate.js         Idempotent schema + backfill
server/pages.js, seo.js   Landing, SEO pages (/dbq-grader, /leq-grader, /saq-grader), legal pages, sitemap
server/ai.js, mock.js     Anthropic calls with token/cost reporting; mock AI for dev/tests
views/                    Landing + legal page templates (server-rendered, no JS required)
admin/                    Admin dashboard (served only at /admin, no data in the HTML)
public/app.html, js/, css/  The practice app (SPA at /app)
scripts/                  CLI helpers (migrate, make-admin, grant-pass, simulate-webhook)
test/                     node:test suites
```
