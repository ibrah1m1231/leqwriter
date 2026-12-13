// Legal pages: support email filled in, effective date = first day the server ran (stable), required disclosures.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';

let s;
before(async () => { s = await startServer(); });
after(async () => { await s.close(); });

const SUPPORT = 'frq.studio.support@gmail.com';

test('terms, privacy and refund pages have the support email and no placeholders', async () => {
  for (const slug of ['terms', 'privacy', 'refund']) {
    const r = await s.req('GET', `/${slug}`);
    assert.equal(r.status, 200, slug);
    assert.ok(r.text.includes(`mailto:${SUPPORT}`), `${slug} links the support email`);
    assert.ok(!/\[SUPPORT EMAIL\]|\[DATE\]|\{\{[A-Z_]+\}\}/.test(r.text), `${slug} has no unfilled placeholders`);
    assert.match(r.text, /Effective date: [A-Z][a-z]+ \d{1,2}, \d{4}/, `${slug} shows a real date`);
  }
});

test('the effective date is the first day the server ran and is stored so restarts keep it', async () => {
  const { rows } = await s.db.query("SELECT value FROM app_meta WHERE key = 'legal_effective_date'");
  assert.match(rows[0].value, /^\d{4}-\d{2}-\d{2}$/);
  const shown = new Date(`${rows[0].value}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric' });
  assert.ok((await s.req('GET', '/privacy')).text.includes(`Effective date: ${shown}`));
});

test('privacy discloses operator access and offers deletion by email', async () => {
  const t = (await s.req('GET', '/privacy')).text.replace(/<[^>]+>/g, '');
  assert.match(t, /can access user accounts and submissions through a private admin dashboard/);
  assert.match(t, /only for support, abuse prevention and debugging/);
  assert.match(t, new RegExp(`ask us to delete your account and all of your data by emailing ${SUPPORT.replace(/\./g, '\\.')}`));
});
