// Link-preview image: tags are absolute and present only when APP_URL is set; the PNG is served at the
// advertised size. This file runs in its own process, so it can set APP_URL before the server loads.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

process.env.APP_URL = 'https://frq.example.test/';
const { startServer, config } = await import('./helpers.js');
const { OG_IMAGE } = await import('../server/pages.js');

let s;
before(async () => { s = await startServer(); });
after(async () => { await s.close(); });

const PAGES = ['/', '/dbq-grader', '/leq-grader', '/saq-grader', '/guides/ap-dbq-practice', '/guides/ap-leq-practice', '/guides/ap-saq-practice', '/terms', '/privacy', '/refund'];

// PNG width/height live in the IHDR chunk at bytes 16–23 (big-endian), right after the 8-byte signature.
function pngSize(buf) {
  assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'PNG signature');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

test('with APP_URL set, every public page advertises the absolute share image with size, type and alt', async () => {
  assert.equal(config.appUrl, 'https://frq.example.test', 'trailing slash trimmed');
  const img = `https://frq.example.test${OG_IMAGE.path}`;
  for (const p of PAGES) {
    const html = (await s.req('GET', p)).text;
    for (const tag of [
      `<meta property="og:image" content="${img}">`,
      '<meta property="og:image:width" content="1200">',
      '<meta property="og:image:height" content="630">',
      '<meta property="og:image:type" content="image/png">',
      '<meta name="twitter:card" content="summary_large_image">',
      `<meta name="twitter:image" content="${img}">`,
    ]) assert.ok(html.includes(tag), `${p}: ${tag}`);
    assert.match(html, /<meta property="og:image:alt" content="FRQ Studio: see which rubric points you&#39;re losing\. A sample AP essay/);
    assert.match(html, /<meta name="twitter:image:alt" content="[^"]{40,}">/);
    assert.ok(html.includes(`<meta property="og:url" content="https://frq.example.test${p}">`), `${p}: og:url`);
  }
});

test('the share image is a 1200×630 PNG under 300 KB, served from the advertised path', async () => {
  const file = fileURLToPath(new URL(`../public${OG_IMAGE.path}`, import.meta.url));
  const buf = fs.readFileSync(file);
  assert.deepEqual(pngSize(buf), { width: OG_IMAGE.width, height: OG_IMAGE.height });
  assert.ok(buf.length < 300 * 1024, `size ${buf.length} bytes`);
  const res = await fetch(s.base + OG_IMAGE.path);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/png');
  assert.ok(Buffer.from(await res.arrayBuffer()).equals(buf), 'served bytes match the file');
});
