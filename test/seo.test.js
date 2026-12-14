// Public pages: titles, meta and share tags, one h1, no "instant" claims, consistent facts. No network, no AI.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, config } from './helpers.js';

let s;
before(async () => { s = await startServer(); });
after(async () => { await s.close(); });

const GUIDE_PAGES = ['/guides/ap-dbq-practice', '/guides/ap-leq-practice', '/guides/ap-saq-practice'];
const PAGES = ['/', '/dbq-grader', '/leq-grader', '/saq-grader', ...GUIDE_PAGES, '/terms', '/privacy', '/refund'];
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
    assert.match(r.text, new RegExp(`<meta name="twitter:card" content="${config.appUrl ? 'summary_large_image' : 'summary'}">`), `${p} twitter:card`);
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

test('guides: titles and descriptions as drafted, practice-estimate and not-affiliated notes, exact pricing facts, cross-links', async () => {
  const { GUIDES } = await import('../server/guides.js');
  assert.equal(GUIDES.length, 3);
  const expires = config.passExpiresAt.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/Los_Angeles' });
  for (const g of GUIDES) {
    const r = await s.req('GET', `/guides/${g.slug}`);
    assert.equal(r.status, 200, g.slug);
    assert.ok(r.text.includes(`<title>${g.title}</title>`), `${g.slug} title`);
    assert.ok(g.title.length <= 65 && g.description.length <= 160, `${g.slug} lengths`);
    assert.match(r.text, /<meta property="og:type" content="article">/);
    const t = text(r.text);
    assert.match(t, /not an official AP score/, `${g.slug}: practice-estimate note`);
    assert.match(t, /isn’t affiliated with College Board/, `${g.slug}: not-affiliated note in the body`);
    assert.ok(t.includes(`${config.freeGradings} free gradings`), `${g.slug}: free gradings`);
    assert.ok(t.includes(`up to ${config.passDailyCap} gradings a day and ${config.passWeeklyCap} a week through ${expires}`), `${g.slug}: cap and season end`);
    assert.ok(t.includes('For ages 13+; if you’re under 18, a parent or guardian must make or approve the purchase.'), `${g.slug}: age rule`);
    assert.ok(r.text.includes(`href="/${g.grader}"`), `${g.slug}: links to its grader`);
    for (const o of GUIDES.filter((x) => x !== g)) assert.ok(r.text.includes(`href="/guides/${o.slug}"`), `${g.slug}: links to ${o.slug}`);
    assert.ok(!/application\/ld\+json|aggregateRating|reviewCount|ratingValue/i.test(r.text), `${g.slug}: no rating/review markup`);
    assert.ok(!/testimonial|students (use|love|trust)|\d[\d,]* (students|users|essays graded)/i.test(t), `${g.slug}: no testimonials or stats`);
  }
  assert.equal((await s.req('GET', '/guides/not-a-guide')).status, 404);
});

test('each grader page links to its guide, and the footer links to all three guides', async () => {
  for (const [grader, guide] of [['/dbq-grader', 'ap-dbq-practice'], ['/leq-grader', 'ap-leq-practice'], ['/saq-grader', 'ap-saq-practice']]) {
    const html = (await s.req('GET', grader)).text;
    assert.equal((html.match(new RegExp(`href="/guides/${guide}"`, 'g')) || []).length, 2, `${grader}: in-page link + footer link`);
  }
  const home = (await s.req('GET', '/')).text;
  for (const g of GUIDE_PAGES) assert.ok(home.includes(`href="${g}"`), `footer links ${g}`);
});

test('without APP_URL there are no share-image tags (a relative og:image would break previews)', async () => {
  if (config.appUrl) return; // covered by test/og.test.js
  for (const p of PAGES) {
    const html = (await s.req('GET', p)).text;
    assert.ok(!/og:image|twitter:image/.test(html), `${p}: no image tags without APP_URL`);
    assert.ok(!/og:url|rel="canonical"/.test(html), `${p}: no relative og:url/canonical`);
  }
});

