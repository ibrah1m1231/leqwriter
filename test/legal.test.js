// Legal pages: owner decisions (age, liability, refunds, Anthropic data), support email, effective date,
// disclosures, and no placeholders. All local: no network, no AI calls.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';

let s;
before(async () => { s = await startServer(); });
after(async () => { await s.close(); });

const SUPPORT = 'frq.studio.support@gmail.com';
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const page = async (p) => { const r = await s.req('GET', p); assert.equal(r.status, 200, p); return r.text; };

test('legal pages: support email, a real effective date, and no placeholders or draft banners', async () => {
  for (const slug of ['terms', 'privacy', 'refund']) {
    const html = await page(`/${slug}`);
    assert.ok(html.includes(`mailto:${SUPPORT}`), `${slug} links the support email`);
    assert.match(html, /Effective date: [A-Z][a-z]+ \d{1,2}, \d{4}/, `${slug} shows a real date`);
    const body = html.slice(html.indexOf('<article'), html.indexOf('</article>'));
    for (const bad of [/\[OWNER/i, /Draft for the owner/i, /\[SUPPORT EMAIL\]/, /\[DATE\]/, /\[\d+\]/, /\{\{[A-Z_]+\}\}/, /\bTODO\b/, /\bTBD\b/, /s-review/, /placeholder/i]) {
      assert.ok(!bad.test(body), `${slug} has no ${bad}`);
    }
  }
});

test('the effective date is the first day the server ran and is stored so restarts keep it', async () => {
  const { rows } = await s.db.query("SELECT value FROM app_meta WHERE key = 'legal_effective_date'");
  assert.match(rows[0].value, /^\d{4}-\d{2}-\d{2}$/);
  const shown = new Date(`${rows[0].value}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric' });
  assert.ok((await page('/privacy')).includes(`Effective date: ${shown}`));
});

test('decision 1, age: 13+, under 18 needs a parent or guardian, who makes or approves purchases', async () => {
  const terms = text(await page('/terms'));
  assert.match(terms, /You must be 13 or older\. If you are under 13, you may not create an account\./);
  assert.match(terms, /If you are under 18, you may use FRQ Studio only with permission from a parent or guardian/);
  assert.match(terms, /Purchases by users under 18, including the Exam Season Pass, must be made or approved by a parent or guardian/);
  const privacy = text(await page('/privacy'));
  assert.match(privacy, /FRQ Studio is for users 13 and older\. Users under 13 may not create an account/);
  assert.match(privacy, /Users under 18 may use FRQ Studio only with permission from a parent or guardian/);
});

test('decision 2, liability: as is, estimates only, 12-month cap, and the fraud/willful-misconduct carve-out', async () => {
  const terms = text(await page('/terms'));
  assert.match(terms, /provided "as is" and "as available", without warranties/);
  assert.match(terms, /AI scores and feedback are estimates for practice\. They do not guarantee any AP exam score or outcome\./);
  assert.match(terms, /To the maximum extent permitted by law, our total liability .* limited to the amount you paid us for the service in the 12 months before the claim/);
  assert.match(terms, /Nothing in these terms limits or excludes liability that the law does not allow .* such as liability for fraud or willful misconduct/);
});

test('decision 3, refunds: 14 days and 10 gradings, the same everywhere, through Polar, refund removes access', async () => {
  const rule = /[Ff]ull refund within 14 days (of purchase )?(,? as long as you've|if you've) used 10 or fewer gradings/;
  const refund = text(await page('/refund'));
  assert.match(refund, rule);
  assert.match(refund, /After 14 days, or after more than 10 gradings, the Exam Season Pass can't be refunded, except where a refund is required by law/);
  assert.match(refund, new RegExp(`Email ${SUPPORT.replace(/\./g, '\\.')} from the email address on your account`));
  assert.match(refund, /processed through Polar, our merchant of record, back to the original payment method/);
  assert.match(refund, /A refunded Exam Season Pass loses access/);
  const terms = text(await page('/terms'));
  assert.match(terms, rule);
  assert.match(terms, /After 14 days, or after more than 10 gradings, there are no refunds except where required by law/);
  const landing = text(await page('/'));
  assert.match(landing, rule, 'landing pricing/FAQ');
  // Nothing anywhere promises a different refund window. ("7 days" alone is fine: the weekly fair-use limit is
  // a rolling 7 days. It's only wrong next to a refund.)
  const otherWindow = /refund[^.]{0,80}\b(7|30) days\b|\b(7|30) days\b[^.]{0,80}refund|\b(7|30)-day refund|money-back/i;
  for (const t of [refund, terms, landing]) assert.ok(!otherWindow.test(t));
  assert.ok(otherWindow.test('Full refund within 7 days of purchase.'), 'the guard still catches a wrong window');
  // The app's paywall and account copy read the same numbers from /api/config.
  const cfg = await s.req('GET', '/api/config');
  assert.equal(cfg.json.plans.refundDays, 14);
  assert.equal(cfg.json.plans.refundMaxGradings, 10);
});

test('decision 4, AI provider: essays go to Anthropic, no training, 30-day deletion, sources linked', async () => {
  const html = await page('/privacy');
  const t = text(html);
  assert.match(t, /the essays and prompts you submit are sent to Anthropic's API to generate your grading and feedback/);
  assert.match(t, /Anthropic does not use this content to train its models/);
  assert.match(t, /Anthropic automatically deletes API inputs and outputs within 30 days/);
  assert.match(t, /flagged as violating that policy can be kept for up to 2 years/);
  for (const href of ['https://www.anthropic.com/legal/commercial-terms',
    'https://privacy.claude.com/en/articles/7996868-is-my-data-used-for-model-training',
    'https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data']) {
    assert.ok(html.includes(`href="${href}"`), `links ${href}`);
  }
});

test('existing disclosures stay: operator access for support/abuse/debugging (logged), deletion by email in 30 days', async () => {
  const t = text(await page('/privacy'));
  assert.match(t, /can access user accounts and submissions through a private admin dashboard/);
  assert.match(t, /only for support, abuse prevention and debugging/);
  assert.match(t, /every time the operator views an account or a submission, it is logged/);
  assert.match(t, new RegExp(`ask us to delete your account and all of your data by emailing ${SUPPORT.replace(/\./g, '\\.')}`));
  assert.match(t, /within 30 days/);
});
