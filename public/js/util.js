// ---------- DOM helpers ----------
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function html(strings, ...vals) {
  return strings.reduce((out, s, i) => out + s + (i < vals.length ? (vals[i] ?? '') : ''), '');
}

export function fmtTime(sec) {
  const neg = sec < 0; sec = Math.abs(Math.round(sec));
  const m = Math.floor(sec / 60), s = sec % 60;
  return `${neg ? '+' : ''}${m}:${String(s).padStart(2, '0')}`;
}

export function timeAgo(iso) {
  const d = (Date.now() - new Date(iso).getTime()) / 1000;
  if (d < 60) return 'just now';
  if (d < 3600) return `${Math.floor(d / 60)}m ago`;
  if (d < 86400) return `${Math.floor(d / 3600)}h ago`;
  if (d < 86400 * 7) return `${Math.floor(d / 86400)}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export const wordCount = (t) => (t.trim() ? t.trim().split(/\s+/).length : 0);

export const storage = {
  get(key, fallback = null) { try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; } },
  set(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch { /* full or blocked */ } },
  del(key) { try { localStorage.removeItem(key); } catch { /* ignore */ } },
};

// ---------- Toasts ----------
export function toast(msg, type = 'info', ms = 3800) {
  const root = document.getElementById('toastRoot');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  root.appendChild(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 400); }, ms);
}

// ---------- Score color ----------
export function scoreColor(pct) {
  if (pct >= 0.85) return '#34d399';
  if (pct >= 0.65) return '#22d3ee';
  if (pct >= 0.45) return '#a78bfa';
  if (pct >= 0.25) return '#fbbf24';
  return '#f87171';
}

export function ring(pct, size = 58, stroke = 6) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  return `<svg viewBox="0 0 ${size} ${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="rgba(255,255,255,.08)" stroke-width="${stroke}"/>
  <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${scoreColor(pct)}" stroke-width="${stroke}" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - pct)}"/></svg>`;
}

// ---------- Word diff (LCS) ----------
function tokenize(text) {
  // words with their trailing whitespace preserved
  const out = [];
  const re = /(\S+)(\s*)/g;
  let m;
  const lead = text.match(/^\s*/)[0];
  while ((m = re.exec(text))) out.push({ w: m[1], ws: m[2] });
  if (out.length && lead) out[0].lead = lead;
  return out;
}

export function diffWords(a, b) {
  const A = tokenize(a), B = tokenize(b);
  // trim common prefix/suffix to shrink the DP table
  let start = 0;
  while (start < A.length && start < B.length && A[start].w === B[start].w) start++;
  let endA = A.length, endB = B.length;
  while (endA > start && endB > start && A[endA - 1].w === B[endB - 1].w) { endA--; endB--; }
  const a2 = A.slice(start, endA), b2 = B.slice(start, endB);
  const n = a2.length, m = b2.length;
  const ops = [];
  for (let i = 0; i < start; i++) ops.push({ op: 'eq', t: B[i] });
  if (n * m > 8_000_000) {
    a2.forEach((t) => ops.push({ op: 'del', t }));
    b2.forEach((t) => ops.push({ op: 'ins', t }));
  } else {
    const W = m + 1;
    const dp = new Uint16Array((n + 1) * W);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i * W + j] = a2[i].w === b2[j].w ? dp[(i + 1) * W + j + 1] + 1 : Math.max(dp[(i + 1) * W + j], dp[i * W + j + 1]);
      }
    }
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (a2[i].w === b2[j].w) { ops.push({ op: 'eq', t: b2[j] }); i++; j++; }
      else if (dp[(i + 1) * W + j] >= dp[i * W + j + 1]) { ops.push({ op: 'del', t: a2[i] }); i++; }
      else { ops.push({ op: 'ins', t: b2[j] }); j++; }
    }
    while (i < n) ops.push({ op: 'del', t: a2[i++] });
    while (j < m) ops.push({ op: 'ins', t: b2[j++] });
  }
  for (let i = endB; i < B.length; i++) ops.push({ op: 'eq', t: B[i] });
  return ops;
}

export function renderDiff(a, b) {
  const ops = diffWords(a, b);
  let out = '', added = 0, removed = 0;
  let k = 0;
  while (k < ops.length) {
    const op = ops[k].op;
    let run = [];
    while (k < ops.length && ops[k].op === op) run.push(ops[k++].t);
    if (op === 'eq') out += run.map((t) => esc(t.w) + esc(t.ws)).join('');
    else {
      const words = run.map((t, idx) => esc(t.w) + (idx < run.length - 1 ? esc(t.ws) : '')).join('');
      const trail = run[run.length - 1].ws;
      if (op === 'ins') { added += run.length; out += `<ins class="d">${words}</ins>${esc(trail || ' ')}`; }
      else { removed += run.length; out += `<del class="d">${words}</del>${esc(/\n/.test(trail) ? '' : ' ')}`; }
    }
  }
  return { html: out, added, removed };
}

// ---------- Annotation highlighter ----------
const norm = (s) => s.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[—–]/g, '-');

function findQuote(text, quote) {
  if (!quote) return -1;
  let i = text.indexOf(quote);
  if (i >= 0) return [i, quote.length];
  const nt = norm(text).toLowerCase(), nq = norm(quote).toLowerCase().trim();
  i = nt.indexOf(nq);
  if (i >= 0) return [i, nq.length];
  // whitespace-insensitive regex match
  const words = nq.split(/\s+/).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (words.length >= 3) {
    const re = new RegExp(words.join('\\s+'));
    const m = re.exec(nt);
    if (m) return [m.index, m[0].length];
    // fall back to the first 6 words
    const re2 = new RegExp(words.slice(0, Math.min(6, words.length)).join('\\s+'));
    const m2 = re2.exec(nt);
    if (m2) return [m2.index, m2[0].length];
  }
  return null;
}

export function renderAnnotated(text, annotations) {
  const ranges = [];
  annotations.forEach((a, idx) => {
    const r = findQuote(text, a.quote);
    if (r && r !== -1) ranges.push({ start: r[0], end: r[0] + r[1], idx, type: a.type });
  });
  ranges.sort((x, y) => x.start - y.start);
  const kept = [];
  let lastEnd = -1;
  for (const r of ranges) { if (r.start >= lastEnd) { kept.push(r); lastEnd = r.end; } }
  let out = '', pos = 0;
  for (const r of kept) {
    out += esc(text.slice(pos, r.start));
    out += `<mark class="ann ${esc(r.type)}" data-ann="${r.idx}">${esc(text.slice(r.start, r.end))}<sup>${r.idx + 1}</sup></mark>`;
    pos = r.end;
  }
  out += esc(text.slice(pos));
  return { html: out, found: new Set(kept.map((r) => r.idx)) };
}

// ---------- Confetti ----------
export function confetti() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const c = document.getElementById('confetti');
  const ctx = c.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  c.width = innerWidth * dpr; c.height = innerHeight * dpr; ctx.scale(dpr, dpr);
  const colors = ['#a78bfa', '#22d3ee', '#f472b6', '#34d399', '#fbbf24'];
  const parts = Array.from({ length: 160 }, () => ({
    x: innerWidth / 2 + (Math.random() - .5) * 200, y: innerHeight * .35,
    vx: (Math.random() - .5) * 16, vy: -Math.random() * 14 - 4, r: Math.random() * 6 + 3,
    c: colors[Math.floor(Math.random() * colors.length)], rot: Math.random() * 6, vr: (Math.random() - .5) * .3,
  }));
  let frame = 0;
  (function tick() {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    parts.forEach((p) => {
      p.vy += .35; p.vx *= .99; p.x += p.vx; p.y += p.vy; p.rot += p.vr;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillStyle = p.c;
      ctx.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2); ctx.restore();
    });
    if (++frame < 200) requestAnimationFrame(tick); else ctx.clearRect(0, 0, innerWidth, innerHeight);
  })();
}

// ---------- Count-up ----------
export function countUp(el, to, ms = 1400) {
  const t0 = performance.now();
  (function step(t) {
    const p = Math.min(1, (t - t0) / ms);
    el.textContent = Math.round(to * (1 - Math.pow(1 - p, 3)));
    if (p < 1) requestAnimationFrame(step);
  })(t0);
}
