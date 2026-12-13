// Public pages: titles, meta and share tags, one h1, no "instant" claims, consistent facts. No network, no AI.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, config } from './helpers.js';

let s;
before(async () => { s = await startServer(); });
after(async () => { await s.close(); });

const PAGES = ['/', '/dbq-grader', '/leq-grader', '/saq-grader', '/terms', '/privacy', '/refund'];
const attr = (html, re) => (html.match(re) || [])[1];
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('every public page has a short title, a description, share tags and exactly one h1', async () => {
  for (const p of PAGES) {
    const r = await s.req('GET', p);
    assert.equal(r.status, 200, p);
    const title = attr(r.text, /<title>([^<]+)<\/title>/);
    assert.ok(title && title.length <= 65, `${p} title "${title}" should be at most 65 characters`);
    assert.ok((attr(r.text, /<meta name="description" content="([^"]+)"/) || '').length >= 30, `${p} description`);
    for (const tag of ['og:title', 'og:description', 'og:type', 'og:site_name']) {
      assert.match(r.text, new RegExp(`<meta property="${tag}" content="[^"]+"`), `${p} ${tag}`);
    }
    assert.match(r.text, /<meta name="twitter:card" content="summary">/, `${p} twitter:card`);
    assert.equal((r.text.match(/<h1[\s>]/g) || []).length, 1, `${p} has one h1`);
    if (config.appUrl) {
      assert.ok(r.text.includes(`<link rel="canonical" href="${config.appUrl}${p}">`), `${p} canonical`);
      assert.ok(r.text.includes(`<meta property="og:url" content="${config.appUrl}${p}">`), `${p} og:url`);
    }
  }
});

test('public pages make no "instant" or guaranteed-score claims and keep the not-affiliated note', async () => {
  for (const p of PAGES) {
    const t = text((await s.req('GET', p)).text);
    assert.ok(!/\binstant(ly)? (scor|grad|result)/i.test(t), `${p}: no instant-scoring claim`);
    const withoutDenials = t.replace(/(can't|cannot|no tool can|do not|does not|don't) guarantee/gi, '');
    assert.ok(!/guarantee/i.test(withoutDenials), `${p}: no guarantee claim`);
    assert.match(t, /[Nn]ot affiliated with (or endorsed by )?College Board/, `${p}: not-affiliated note`);
  }
});

test('price, refund window and refund grading limit match config everywhere they appear', async () => {
  const price = `$${(config.passPriceCents / 100).toFixed(2)}`;
  for (const p of PAGES) {
    const t = text((await s.req('GET', p)).text);
    for (const m of t.match(/\$\d+\.\d\d/g) || []) assert.equal(m, price, `${p}: price ${m}`);
    for (const m of t.match(/refund within \d+ days/gi) || []) assert.match(m, new RegExp(`${config.refundDays} days`), `${p}: ${m}`);
    for (const m of t.match(/\d+ or fewer gradings/g) || []) assert.equal(m, `${config.refundMaxGradings} or fewer gradings`, `${p}: ${m}`);
  }
});

test('sitemap lists every public page and robots keeps the app, admin and API out', async () => {
  const sm = (await s.req('GET', '/sitemap.xml')).text;
  for (const p of PAGES) assert.ok(sm.includes(`${p}</loc>`), `sitemap has ${p}`);
  const rb = (await s.req('GET', '/robots.txt')).text;
  for (const d of ['/api/', '/admin', '/app']) assert.ok(rb.includes(`Disallow: ${d}`), `robots disallows ${d}`);
});
