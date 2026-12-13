// Server-rendered marketing pages: landing, SEO landing pages, legal pages, sitemap.
// They share one tiny layout + /css/site.css and load no framework, so they stay fast on phones.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { recordEvent } from './events.js';
import { sha } from './util.js';
import { SEO_PAGES } from './seo.js';
import { GUIDES, guideBody, guideForGrader } from './guides.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const BOT_RE = /bot|crawl|spider|slurp|preview|facebookexternalhit|curl|wget|python|headless|lighthouse|monitor/i;

// Link-preview image (source: design/og-image.html). Share-preview tags need an absolute URL, so they're
// only emitted when APP_URL is set, like og:url and the canonical link.
export const OG_IMAGE = {
  path: '/og/frq-studio-1200x630.png', width: 1200, height: 630,
  alt: "FRQ Studio: see which rubric points you're losing. A sample AP essay scored row by row: thesis, contextualization, evidence and analysis. 3 free gradings.",
};

export const LEGAL_NOTE = 'FRQ Studio is an independent study tool. It is not affiliated with or endorsed by College Board. AP® and Advanced Placement® are trademarks registered by College Board, which does not endorse this site. AI scores are practice estimates, not official AP scores.';

function layout({ title, description, canonicalPath, body, scripts = [], noindex = false, ogType = 'website' }) {
  const canonical = config.appUrl ? `<link rel="canonical" href="${esc(config.appUrl + canonicalPath)}">` : '';
  const year = new Date().getFullYear();
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
${canonical}
${noindex ? '<meta name="robots" content="noindex">' : ''}
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:type" content="${ogType}">
<meta property="og:site_name" content="FRQ Studio">
${config.appUrl ? `<meta property="og:url" content="${esc(config.appUrl + canonicalPath)}">` : ''}
${config.appUrl ? `<meta property="og:image" content="${esc(config.appUrl + OG_IMAGE.path)}">
<meta property="og:image:width" content="${OG_IMAGE.width}">
<meta property="og:image:height" content="${OG_IMAGE.height}">
<meta property="og:image:type" content="image/png">
<meta property="og:image:alt" content="${esc(OG_IMAGE.alt)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${esc(config.appUrl + OG_IMAGE.path)}">
<meta name="twitter:image:alt" content="${esc(OG_IMAGE.alt)}">` : '<meta name="twitter:card" content="summary">'}
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="theme-color" content="#0b0920">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/css/site.css">
${scripts.map((s) => `<script src="${s}" defer></script>`).join('\n')}
</head>
<body>
<header class="s-nav">
  <a class="s-brand" href="/" aria-label="FRQ Studio home"><span class="s-mark">5</span><span>FRQ <em>Studio</em></span></a>
  <nav class="s-links" aria-label="Main">
    <a href="/#demo">Demo</a><a href="/#pricing">Pricing</a><a href="/#faq">FAQ</a>
  </nav>
  <a class="s-btn s-btn-sm" href="/app" data-app-link>Start free</a>
</header>
<main>
${body}
</main>
<footer class="s-foot">
  <div class="s-foot-inner">
    <div>
      <a class="s-brand" href="/"><span class="s-mark">5</span><span>FRQ <em>Studio</em></span></a>
      <p class="s-fine">${esc(LEGAL_NOTE)}</p>
    </div>
    <nav class="s-foot-links" aria-label="Footer">
      <a href="/dbq-grader">DBQ grader</a><a href="/leq-grader">LEQ grader</a><a href="/saq-grader">SAQ grader</a>
      <a href="/guides/ap-dbq-practice">DBQ guide</a><a href="/guides/ap-leq-practice">LEQ guide</a><a href="/guides/ap-saq-practice">SAQ guide</a>
      <a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="/refund">Refunds</a>
    </nav>
  </div>
  <p class="s-fine s-center">© ${year} FRQ Studio</p>
</footer>
</body>
</html>`;
}

function seoBody(p) {
  return `
<section class="s-hero s-hero-sm">
  <p class="s-eyebrow">${esc(p.eyebrow)}</p>
  <h1>${esc(p.h1)}</h1>
  <p class="s-lead">${esc(p.lead)}</p>
  <div class="s-cta-row"><a class="s-btn" href="/app#/practice/${esc(p.sectionId)}" data-app-link>${esc(p.cta)}</a><a class="s-btn s-btn-ghost" href="/#demo">See a sample grading</a></div>
  <p class="s-note">${config.freeGradings} free gradings · no card needed</p>
</section>
<section class="s-section s-narrow">
  <h2>How the ${esc(p.abbr)} is scored</h2>
  <p>${esc(p.rubricIntro)}</p>
  <ol class="s-rubric">${p.rubric.map(([name, pts, what]) => `<li><div><b>${esc(name)}</b><span class="s-pts">${esc(pts)}</span></div><p>${esc(what)}</p></li>`).join('')}</ol>
  <h2>Where students usually lose points</h2>
  <ul class="s-list">${p.pitfalls.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
  <h2>How FRQ Studio helps</h2>
  <ul class="s-list">${p.helps.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
  <div class="s-card s-cta-card">
    <h3>Write one ${esc(p.abbr)} today. Find out which rubric points you're missing.</h3>
    <a class="s-btn" href="/app#/practice/${esc(p.sectionId)}" data-app-link>${esc(p.cta)}</a>
    <p class="s-fine">Scores are practice estimates from AI, not official AP scores. Use it to practice and study, not to do graded assignments for you.</p>
  </div>
  ${guideForGrader(p.slug) ? `<p class="s-guide-related">Want the full walkthrough? Read the <a href="/guides/${esc(guideForGrader(p.slug).slug)}">${esc(p.abbr)} practice guide</a>.</p>` : ''}
</section>`;
}

export function mountPages(app, { db, root, jwtSecret }) {
  const views = path.join(root, 'views');
  const read = (f) => fs.readFileSync(path.join(views, f), 'utf8');
  const sendHtml = (res, html, { cache = 'public, max-age=300' } = {}) => res.set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': cache }).send(html);

  // Count a page view server-side (can't be faked from the browser): one per visitor per page per day, bots skipped.
  const trackView = (req, type, page) => {
    const ua = req.get('user-agent') || '';
    if (!ua || BOT_RE.test(ua) || req.method !== 'GET') return;
    const day = new Date().toISOString().slice(0, 10);
    const visitor = sha(`${req.ip}|${ua}|${day}|${jwtSecret}`).slice(0, 20);
    const meta = { page };
    const ref = req.get('referer');
    if (ref) { try { const h = new URL(ref).hostname; if (h && h !== req.hostname) meta.ref = h; } catch { /* ignore */ } }
    for (const k of ['utm_source', 'utm_medium', 'utm_campaign']) if (req.query[k]) meta[k] = String(req.query[k]).slice(0, 60);
    if (req.query.ref) meta.referralCode = String(req.query.ref).slice(0, 16);
    recordEvent(db, { type, meta, dedupeKey: `${type}:${page}:${visitor}:${day}` });
  };

  const landing = layout({
    title: 'FRQ Studio — AI grading for AP FRQs, DBQs, LEQs & SAQs',
    description: 'Write an AP free-response answer and see exactly which rubric points you earned and which you lost, with line-by-line feedback and an upgraded version. 3 free gradings.',
    canonicalPath: '/',
    body: read('landing.html').replaceAll('{{FREE}}', String(config.freeGradings)).replaceAll('{{CAP}}', String(config.passDailyCap)).replaceAll('{{WEEK_CAP}}', String(config.passWeeklyCap)).replaceAll('{{SEASON_CAP}}', String(config.passSeasonCap))
      .replaceAll('{{PRICE}}', (config.passPriceCents / 100).toFixed(2)).replaceAll('{{PASS}}', esc(config.passName))
      .replaceAll('{{BONUS}}', String(config.referralBonus))
      .replaceAll('{{REFUND_DAYS}}', String(config.refundDays)).replaceAll('{{REFUND_MAX}}', String(config.refundMaxGradings))
      .replaceAll('{{EXPIRES}}', config.passExpiresAt.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/Los_Angeles' })),
    scripts: ['/js/landing.js'],
  });
  app.get('/', (req, res) => { trackView(req, 'landing_view', '/'); sendHtml(res, landing, { cache: 'no-cache' }); });

  for (const p of SEO_PAGES) {
    const html = layout({ title: p.title, description: p.description, canonicalPath: `/${p.slug}`, body: seoBody(p), scripts: ['/js/landing.js'] });
    app.get(`/${p.slug}`, (req, res) => { trackView(req, 'seo_view', `/${p.slug}`); sendHtml(res, html); });
  }

  for (const g of GUIDES) {
    const html = layout({ title: g.title, description: g.description, canonicalPath: `/guides/${g.slug}`, body: guideBody(g), scripts: ['/js/landing.js'], ogType: 'article' });
    app.get(`/guides/${g.slug}`, (req, res) => { trackView(req, 'seo_view', `/guides/${g.slug}`); sendHtml(res, html); });
  }

  // Effective date of the legal pages: LEGAL_EFFECTIVE_DATE, or the first day this server ran against this
  // database (the deploy date), remembered in app_meta so restarts don't change it.
  let effectiveDate = null;
  const ready = (async () => {
    let iso = config.legalEffectiveDate;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: config.dailyResetTz }).format(new Date()); // YYYY-MM-DD
      await db.query("INSERT INTO app_meta (key, value) VALUES ('legal_effective_date', $1) ON CONFLICT (key) DO NOTHING", [today]);
      const { rows } = await db.query("SELECT value FROM app_meta WHERE key = 'legal_effective_date'");
      iso = rows[0]?.value || today;
    }
    effectiveDate = new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric' });
  })().catch((e) => { console.error('[pages] could not set the legal effective date', e.message); });

  const supportLink = `<a href="mailto:${esc(config.supportEmail)}">${esc(config.supportEmail)}</a>`;
  const legal = [
    ['terms', 'Terms of Service — FRQ Studio', 'The rules for using FRQ Studio.'],
    ['privacy', 'Privacy Policy — FRQ Studio', 'What FRQ Studio collects, why, who can see it, and how to delete your data.'],
    ['refund', 'Refund Policy — FRQ Studio', 'How refunds work for the FRQ Studio Exam Season Pass.'],
  ];
  for (const [slug, title, description] of legal) {
    let html = null;
    const render = () => layout({
      title, description, canonicalPath: `/${slug}`,
      body: `<article class="s-section s-narrow s-legal">${read(`${slug}.html`)
        .replaceAll('{{FREE}}', String(config.freeGradings)).replaceAll('{{CAP}}', String(config.passDailyCap)).replaceAll('{{WEEK_CAP}}', String(config.passWeeklyCap)).replaceAll('{{SEASON_CAP}}', String(config.passSeasonCap))
        .replaceAll('{{PRICE}}', (config.passPriceCents / 100).toFixed(2)).replaceAll('{{PASS}}', esc(config.passName))
        .replaceAll('{{SUPPORT_LINK}}', supportLink)
        .replaceAll('{{REFUND_DAYS}}', String(config.refundDays)).replaceAll('{{REFUND_MAX}}', String(config.refundMaxGradings))
        .replaceAll('{{EFFECTIVE_DATE}}', esc(effectiveDate || 'the date this page was published'))}</article>`,
    });
    app.get(`/${slug}`, async (_req, res) => {
      await ready;
      const out = html ?? render();
      if (effectiveDate) html = out; // cache only once the real date is known
      sendHtml(res, out);
    });
  }

  // The practice app (SPA). Old links like /#/history are forwarded by landing.js.
  app.get(['/app', '/app/'], (_req, res) => res.set('Cache-Control', 'no-cache').sendFile(path.join(root, 'public', 'app.html')));

  // Admin shell: contains no data; everything comes from /api/admin/*, which 404s for non-admins.
  const adminDir = path.join(root, 'admin');
  const adminHeaders = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' };
  app.get(['/admin', '/admin/'], (_req, res) => res.set(adminHeaders).sendFile(path.join(adminDir, 'admin.html')));
  app.get('/admin/admin.js', (_req, res) => res.set(adminHeaders).type('application/javascript').sendFile(path.join(adminDir, 'admin.js')));
  app.get('/admin/admin.css', (_req, res) => res.set(adminHeaders).type('text/css').sendFile(path.join(adminDir, 'admin.css')));

  app.get('/robots.txt', (_req, res) => res.type('text/plain').send(`User-agent: *\nDisallow: /api/\nDisallow: /admin\nDisallow: /app\n${config.appUrl ? `Sitemap: ${config.appUrl}/sitemap.xml\n` : ''}`));
  app.get('/sitemap.xml', (req, res) => {
    const base = config.appUrl || `${req.protocol}://${req.get('host')}`;
    const urls = ['/', ...SEO_PAGES.map((p) => `/${p.slug}`), ...GUIDES.map((g) => `/guides/${g.slug}`), '/terms', '/privacy', '/refund'];
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<url><loc>${esc(base + u)}</loc></url>`).join('')}</urlset>`);
  });
}
