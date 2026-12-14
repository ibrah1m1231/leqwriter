// FRQ Studio private admin dashboard. Vanilla ES module, no libraries.
// All data comes from /api/admin/*, which verifies admin status server-side on every request.
import { COURSES, SECTIONS } from '/js/data.js';

const $app = document.getElementById('app');
const $tip = document.getElementById('tip');
const SECRET_KEY = 'frq.adminKey';

// ------------------------------------------------------------------ helpers
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (n) => Number(n || 0).toLocaleString('en-US');
const usd = (cents) => { const c = Number(cents || 0); return `${c < 0 ? '-' : ''}$${(Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`; };
const usdF = (dollars, d = 2) => { const v = Number(dollars || 0); return `${v < 0 ? '-' : ''}$${Math.abs(v).toFixed(d)}`; };
const pct = (x, d = 0) => (x == null || Number.isNaN(Number(x)) ? '—' : `${(Number(x) * 100).toFixed(d)}%`);
const dt = (s) => (s ? new Date(s).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—');
// Plain YYYY-MM-DD values are calendar days (UTC on the server): show that day, not the viewer's shifted one.
const day = (s) => {
  if (!s) return '—';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return new Date(`${s}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  return new Date(s).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};
const ago = (s) => {
  if (!s) return 'never';
  const m = Math.round((Date.now() - new Date(s)) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  if (m < 1440) return `${Math.round(m / 60)}h ago`;
  return `${Math.round(m / 1440)}d ago`;
};
const isoDay = (d) => d.toISOString().slice(0, 10);
const mmss = (sec) => { const t = Math.max(0, Math.round(Number(sec) || 0)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
const courseName = (id) => (COURSES[id]?.short || COURSES[id]?.name || id || '—');
const sectionName = (id) => { const s = SECTIONS.find((x) => x.id === id); return s ? s.abbr || s.name : id || '—'; };

function token() {
  try { return JSON.parse(localStorage.getItem('frq.auth') || 'null')?.token || null; } catch { return null; }
}

class ApiError extends Error { constructor(msg, status, code) { super(msg); this.status = status; this.code = code; } }

async function api(path, { method = 'GET', body, raw = false } = {}) {
  const headers = {};
  const t = token();
  if (t) headers.Authorization = `Bearer ${t}`;
  const key = sessionStorage.getItem(SECRET_KEY);
  if (key) headers['x-admin-secret'] = key;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`/api/admin${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  if (raw && res.ok) return res;
  let data = {};
  try { data = await res.json(); } catch { /* non-JSON */ }
  if (!res.ok) throw new ApiError(data.error || `Request failed (${res.status})`, res.status, data.code);
  return data;
}

function toast(msg) {
  const el = document.createElement('div');
  el.className = 'a-toast';
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2600);
}

function modal(html, { small = false } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'a-modal';
  wrap.innerHTML = `<div class="box${small ? ' sm' : ''}" role="dialog" aria-modal="true"><button class="btn sm x" data-close>Close</button>${html}</div>`;
  const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  wrap.addEventListener('click', (e) => { if (e.target === wrap || e.target.closest('[data-close]')) close(); });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(wrap);
  return { el: wrap, close };
}

// ------------------------------------------------------------------ tooltips (shared by every chart)
function showTip(html, x, y) {
  $tip.innerHTML = html;
  $tip.hidden = false;
  const r = $tip.getBoundingClientRect();
  const left = Math.min(window.innerWidth - r.width - 8, Math.max(8, x - r.width / 2));
  const top = y - r.height - 12 < 8 ? y + 16 : y - r.height - 12;
  $tip.style.left = `${left}px`;
  $tip.style.top = `${top}px`;
}
const hideTip = () => { $tip.hidden = true; };
document.addEventListener('mouseover', (e) => {
  const t = e.target.closest('[data-tip]');
  if (!t) return hideTip();
  const r = t.getBoundingClientRect();
  showTip(t.getAttribute('data-tip'), r.left + r.width / 2, r.top);
});
document.addEventListener('scroll', hideTip, { passive: true });

// ------------------------------------------------------------------ charts
// Single-series vertical bar chart: one hue, thin bars with 4px rounded tops, 2px gaps,
// recessive gridlines, full-height hover targets, and a table view toggle.
function barChart({ title, rows, label, value, fmt = num, total, height = 160 }) {
  const id = `c${Math.random().toString(36).slice(2, 8)}`;
  const W = 600, H = height, padL = 36, padB = 20, padT = 8;
  const max = Math.max(1, ...rows.map(value));
  const nice = niceMax(max);
  const innerW = W - padL, innerH = H - padB - padT;
  const step = innerW / Math.max(1, rows.length);
  const bw = Math.max(1, Math.min(28, step - 2));
  const ticks = [0, nice / 2, nice];
  const labelEvery = Math.ceil(rows.length / 8);
  const bars = rows.map((r, i) => {
    const v = value(r);
    const h = Math.round((v / nice) * innerH);
    const x = padL + i * step + (step - bw) / 2;
    const y = padT + innerH - h;
    const rad = Math.min(4, bw / 2, h);
    const path = h > 0
      ? `M${x},${padT + innerH} V${y + rad} Q${x},${y} ${x + rad},${y} H${x + bw - rad} Q${x + bw},${y} ${x + bw},${y + rad} V${padT + innerH} Z`
      : '';
    const tip = `${esc(label(r))}: <b>${esc(fmt(v))}</b>`;
    return `<g class="col" data-tip="${esc(tip)}"><rect class="hit" x="${padL + i * step}" y="${padT}" width="${step}" height="${innerH}"></rect>${path ? `<path class="bar" d="${path}"></path>` : ''}</g>`;
  }).join('');
  const grid = ticks.map((t) => {
    const y = padT + innerH - (t / nice) * innerH;
    return `<line class="grid" x1="${padL}" x2="${W}" y1="${y}" y2="${y}"></line><text class="ax" x="${padL - 6}" y="${y + 3}" text-anchor="end">${esc(shortFmt(t, fmt))}</text>`;
  }).join('');
  const xl = rows.map((r, i) => (i % labelEvery === 0
    ? `<text class="ax" x="${padL + i * step + step / 2}" y="${H - 4}" text-anchor="middle">${esc(shortLabel(label(r)))}</text>` : '')).join('');
  const table = `<div class="a-scroll" hidden data-table="${id}"><table class="a-t"><thead><tr><th>${esc(title)}</th><th class="num">Value</th></tr></thead><tbody>${
    rows.map((r) => `<tr><td>${esc(label(r))}</td><td class="num">${esc(fmt(value(r)))}</td></tr>`).join('')}</tbody></table></div>`;
  return `<div class="a-card chart">
    <div class="chart-head"><h2>${esc(title)}</h2><span class="total">${total != null ? esc(total) : ''} <button class="linkish" data-toggle-table="${id}">Table</button></span></div>
    <div data-chart="${id}"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">${grid}${bars}${xl}</svg></div>
    ${table}
  </div>`;
}
function niceMax(v) {
  if (v <= 4) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}
function shortFmt(v, fmt) {
  if (fmt === usd) return v >= 100000 ? `$${Math.round(v / 100000)}k` : `$${Math.round(v / 100)}`;
  return v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k` : String(Math.round(v * 10) / 10);
}
function shortLabel(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? `${Number(m[2])}/${Number(m[3])}` : s;
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-toggle-table]');
  if (!b) return;
  const id = b.dataset.toggleTable;
  const t = document.querySelector(`[data-table="${id}"]`), c = document.querySelector(`[data-chart="${id}"]`);
  const showTable = t.hidden;
  t.hidden = !showTable; c.hidden = showTable;
  b.textContent = showTable ? 'Chart' : 'Table';
});

// Horizontal bars for ranked/ordered lists (funnel, by-subject). Values are labelled directly.
function hbars(rows, { label, value, note, max } = {}) {
  if (!rows.length) return '<div class="a-empty">No data in this range.</div>';
  const m = max ?? Math.max(1, ...rows.map(value));
  return rows.map((r) => {
    const v = value(r);
    return `<div class="hbar"><span>${esc(label(r))}</span><div class="track"><div class="fill" style="width:${Math.max(v > 0 ? 1 : 0, (v / m) * 100).toFixed(1)}%"></div></div>
      <span class="n">${num(v)}${note ? ` <small>${esc(note(r) ?? '')}</small>` : ''}</span></div>`;
  }).join('');
}

// ------------------------------------------------------------------ shell & routing
let me = null;

function shell(active, inner) {
  return `<header class="a-top">
      <span class="a-brand">FRQ Studio <small>admin</small></span>
      <nav class="a-nav">
        <a href="#/" class="${active === 'stats' ? 'on' : ''}">Overview</a>
        <a href="#/users" class="${active === 'users' ? 'on' : ''}">Users</a>
        <a href="#/audit" class="${active === 'audit' ? 'on' : ''}">Audit log</a>
        <a href="/app">Back to app</a>
      </nav>
      <span class="a-who">${esc(me?.email || '')}</span>
    </header><main class="a-main">${inner}</main>`;
}

function notFound() {
  document.title = 'Not found';
  $app.className = '';
  $app.innerHTML = '<div class="a-404"><div><h1>404</h1><p>Not found.</p><p><a href="/">Go home</a></p></div></div>';
}

function askSecret(errMsg) {
  document.title = 'Admin';
  $app.className = '';
  $app.innerHTML = `<div class="a-404"><form id="keyForm" class="a-card" style="width:min(360px,92vw);text-align:left">
      <h2>Admin key</h2><p class="a-sub">This server requires the ADMIN_SECRET key in addition to an admin account. It's kept only for this browser tab.</p>
      ${errMsg ? `<p class="a-msg err">${esc(errMsg)}</p>` : ''}
      <div class="a-row"><input type="password" id="keyIn" autocomplete="off" required style="flex:1"><button class="btn primary">Unlock</button></div>
    </form></div>`;
  document.getElementById('keyIn').focus();
  document.getElementById('keyForm').addEventListener('submit', (e) => {
    e.preventDefault();
    sessionStorage.setItem(SECRET_KEY, document.getElementById('keyIn').value);
    boot();
  });
}

function handleError(err) {
  if (err instanceof ApiError) {
    if (err.status === 404 && !me) return notFound();
    if (err.status === 401 && err.code === 'admin_secret') {
      const had = sessionStorage.getItem(SECRET_KEY);
      sessionStorage.removeItem(SECRET_KEY);
      me = null;
      return askSecret(had ? 'That key was not accepted.' : '');
    }
    if (err.status === 401 || err.status === 403) { me = null; return notFound(); }
  }
  console.error(err);
  const main = $app.querySelector('.a-main');
  const box = `<p class="a-msg err">${esc(err.message || 'Something went wrong.')}</p>`;
  if (main) main.insertAdjacentHTML('afterbegin', box); else $app.innerHTML = box;
}

function parseHash() {
  const h = location.hash.replace(/^#/, '') || '/';
  const [path, qs] = h.split('?');
  return { parts: path.split('/').filter(Boolean), params: new URLSearchParams(qs || '') };
}
function setParams(base, params) {
  const s = params.toString();
  const next = `#${base}${s ? `?${s}` : ''}`;
  if (location.hash !== next) location.hash = next; else route();
}

async function route() {
  hideTip();
  document.querySelectorAll('.a-modal').forEach((m) => m.remove());
  if (!me) return;
  const { parts, params } = parseHash();
  try {
    if (parts[0] === 'users') await viewUsers(params);
    else if (parts[0] === 'user' && parts[1]) await viewUser(parts[1]);
    else if (parts[0] === 'audit') await viewAudit(params);
    else await viewStats(params);
    window.scrollTo(0, 0);
  } catch (err) { handleError(err); }
}

// ------------------------------------------------------------------ overview / stats
async function viewStats(params) {
  const today = new Date();
  const from = params.get('from') || isoDay(new Date(today.getTime() - 29 * 86400000));
  const to = params.get('to') || isoDay(today);
  $app.innerHTML = shell('stats', '<p class="muted">Loading stats…</p>');
  const s = await api(`/stats?from=${from}&to=${to}`);
  document.title = 'Admin · Overview';
  const e = s.economics;
  const preset = (days) => { const f = isoDay(new Date(today.getTime() - (days - 1) * 86400000)); return `#/?from=${f}&to=${isoDay(today)}`; };
  const funnelMax = Math.max(1, ...s.funnel.map((f) => f.n));
  const tile = (k, v, sub, cls = '') => `<div class="a-tile"><div class="k">${esc(k)}</div><div class="v ${cls}">${v}</div>${sub ? `<div class="s">${sub}</div>` : ''}</div>`;
  const userLink = (u) => `<a href="#/user/${esc(u.id)}">${esc(u.email)}</a>`;

  const html = `
    <div class="a-row" style="justify-content:space-between;margin-bottom:14px">
      <div><h1 class="a-h">Overview</h1><p class="a-sub" style="margin:0">${esc(day(s.range.from))} – ${esc(day(s.range.to))} · range filters signups, revenue, gradings, funnel and costs. Times are UTC days.</p></div>
      <form id="rangeForm" class="a-row">
        <a class="btn sm" href="${preset(7)}">7d</a><a class="btn sm" href="${preset(30)}">30d</a><a class="btn sm" href="${preset(90)}">90d</a>
        <input type="date" name="from" value="${esc(s.range.from)}" aria-label="From"><input type="date" name="to" value="${esc(s.range.to)}" aria-label="To">
        <button class="btn">Apply</button>
      </form>
    </div>

    <div class="a-tiles">
      ${tile('Total users', num(s.users.total), `+${num(s.users.today)} today · +${num(s.users.d7)} 7d · +${num(s.users.d30)} 30d`)}
      ${tile('Active (DAU / WAU / MAU)', `${num(s.active.dau)} / ${num(s.active.wau)} / ${num(s.active.mau)}`, 'distinct users with activity in last 1/7/30 days')}
      ${tile('Pass holders now', num(s.paid.paidNow), `${num(s.paid.payingCustomers)} paying customers all-time`)}
      ${tile('Conversion (all-time)', pct(s.paid.conversionAllTime, 1), 'paying customers ÷ all users')}
      ${tile('Net revenue (range)', usd(s.revenue.netCents), `${num(s.revenue.purchases)} purchases · ${num(s.revenue.refunds)} refunds (${usd(s.revenue.refundedCents)})`)}
      ${tile('Gradings (range)', num(s.gradings.total), `avg score ${pct(s.gradings.avgPct)}${s.gradings.legacy ? ` · ${num(s.gradings.legacy)} legacy` : ''}`)}
      ${tile('API cost (range)', usdF(e.apiCostUsd), `${usdF(e.avgCostPerGradingUsd, 3)} / grading · ${usdF(e.costPerActiveUserUsd, 3)} / user`)}
      ${tile('Est. gross margin (range)', usd(e.grossMarginCents), `after ~${usd(e.estFeesCents)} payment fees + API`, e.grossMarginCents < 0 ? 'neg' : 'pos')}
    </div>

    <div class="a-grid two">
      ${barChart({ title: 'Signups by day', rows: s.users.signupsByDay, label: (r) => r.day, value: (r) => r.n, total: `${num(s.users.inRange)} in range` })}
      ${barChart({ title: 'Revenue by day (gross)', rows: s.revenue.byDay, label: (r) => r.day, value: (r) => r.cents, fmt: usd, total: usd(s.revenue.grossCents) })}
    </div>

    <div class="a-grid two">
      <div class="a-card"><h2>Funnel (range)</h2>
        ${hbars(s.funnel, { label: (f) => f.step, value: (f) => f.n, max: funnelMax, note: (f, i) => null })}
        <p class="a-sub" style="margin:8px 0 0">Views are server-side page loads (bots filtered, one per visitor per day). Paywall/checkout/purchase count distinct users.</p>
      </div>
      ${barChart({ title: 'Score distribution', rows: s.gradings.distribution, label: (r) => r.bucket, value: (r) => r.n, height: 140 })}
    </div>

    <div class="a-grid two">
      <div class="a-card"><h2>Gradings by subject</h2>
        ${hbars(s.gradings.bySubject, { label: (r) => courseName(r.key), value: (r) => r.n, note: (r) => `avg ${pct(r.avg_pct)}` })}</div>
      <div class="a-card"><h2>Gradings by question type</h2>
        ${hbars(s.gradings.byType, { label: (r) => sectionName(r.key), value: (r) => r.n, note: (r) => `avg ${pct(r.avg_pct)}` })}</div>
    </div>

    <div class="a-grid two">
      <div class="a-card"><h2>API economics (range)</h2>
        <dl class="kv">
          <dt>Total API cost</dt><dd>${usdF(e.apiCostUsd, 4)}</dd>
          <dt>Grading / generation</dt><dd>${usdF(e.gradeCostUsd, 4)} / ${usdF(e.generateCostUsd, 4)}</dd>
          <dt>Tokens in / out</dt><dd>${num(e.inputTokens)} / ${num(e.outputTokens)}</dd>
          <dt>Avg cost per grading</dt><dd>${usdF(e.avgCostPerGradingUsd, 4)}</dd>
          <dt>Gross revenue</dt><dd>${usd(s.revenue.grossCents)}</dd>
          <dt>Refunded</dt><dd>${usd(s.revenue.refundedCents)}</dd>
          <dt>Est. payment fees</dt><dd>${usd(e.estFeesCents)}</dd>
          <dt>Est. gross margin</dt><dd class="${e.grossMarginCents < 0 ? 'neg' : 'pos'}">${usd(e.grossMarginCents)}</dd>
          <dt>All-time net revenue</dt><dd>${usd(s.revenue.allTimeNetCents)}</dd>
          <dt>Price table ($/MTok)</dt><dd class="muted">in ${e.prices.input} · out ${e.prices.output} · cache read ${e.prices.cacheRead} · cache write ${e.prices.cacheWrite}</dd>
        </dl>
        <p class="a-sub" style="margin:8px 0 0">Costs are estimates from token counts × the configured price table. Fees use PAYMENT_FEE_PCT + PAYMENT_FEE_FIXED_CENTS.</p>
      </div>
      <div class="a-card"><h2>Revenue by week</h2>
        ${s.revenue.byWeek.length ? `<table class="a-t"><thead><tr><th>Week of</th><th class="num">Gross</th><th class="num">Refunded</th><th class="num">Net</th></tr></thead><tbody>${
          s.revenue.byWeek.map((w) => `<tr><td>${esc(day(w.week))}</td><td class="num">${usd(w.cents)}</td><td class="num">${usd(w.refunded)}</td><td class="num">${usd(w.cents - w.refunded)}</td></tr>`).join('')
        }</tbody></table>` : '<div class="a-empty">No payments in this range.</div>'}
      </div>
    </div>

    <div class="a-grid two">
      <div class="a-card"><h2>Top users by gradings (range)</h2>
        ${s.topByGradings.length ? `<table class="a-t"><thead><tr><th>User</th><th class="num">Gradings</th><th class="num">API cost</th></tr></thead><tbody>${
          s.topByGradings.map((u) => `<tr><td>${userLink(u)}</td><td class="num">${num(u.n)}</td><td class="num">${usdF(u.cost, 3)}</td></tr>`).join('')}</tbody></table>` : '<div class="a-empty">None.</div>'}
      </div>
      <div class="a-card"><h2>Top users by API cost (range)</h2>
        ${s.topByCost.length ? `<table class="a-t"><thead><tr><th>User</th><th class="num">API cost</th><th class="num">Calls</th></tr></thead><tbody>${
          s.topByCost.map((u) => `<tr><td>${userLink(u)}</td><td class="num">${usdF(u.cost, 3)}</td><td class="num">${num(u.n)}</td></tr>`).join('')}</tbody></table>` : '<div class="a-empty">None.</div>'}
      </div>
    </div>

    <div class="a-grid two">
      <div class="a-card"><h2>Leads: hit the paywall, haven't bought (${num(s.leads.length)})</h2>
        ${s.leads.length ? `<div class="a-scroll"><table class="a-t"><thead><tr><th>User</th><th>Last paywall</th><th class="num">Hits</th><th>Checkout?</th></tr></thead><tbody>${
          s.leads.map((u) => `<tr><td>${userLink(u)}</td><td>${esc(ago(u.last_paywall))}</td><td class="num">${num(u.paywall_hits)}</td><td>${u.started_checkout ? 'started' : '—'}</td></tr>`).join('')}</tbody></table></div>` : '<div class="a-empty">No leads yet.</div>'}
      </div>
      <div class="a-card"><h2>Recent signups</h2>
        ${s.recentSignups.length ? `<table class="a-t"><tbody>${s.recentSignups.map((u) => `<tr><td>${userLink(u)}</td><td class="num muted">${esc(ago(u.created_at))}</td></tr>`).join('')}</tbody></table>` : '<div class="a-empty">None.</div>'}
        <p class="a-sub" style="margin:10px 0 0">${num(s.inactiveUsers)} users signed up 14+ days ago and haven't been active in 14 days. <a href="#/users?active=inactive30">See inactive users</a></p>
      </div>
    </div>`;
  $app.innerHTML = shell('stats', html);
  document.getElementById('rangeForm').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const fd = new FormData(ev.target);
    setParams('/', new URLSearchParams({ from: fd.get('from'), to: fd.get('to') }));
  });
}

// ------------------------------------------------------------------ users list
const USER_FILTERS = ['q', 'plan', 'status', 'active', 'from', 'to', 'sort', 'dir', 'page'];

async function viewUsers(params) {
  const qs = new URLSearchParams();
  for (const k of USER_FILTERS) if (params.get(k)) qs.set(k, params.get(k));
  if (!qs.get('page')) qs.set('page', '1');
  qs.set('pageSize', '50');
  if (!$app.querySelector('#userTable')) $app.innerHTML = shell('users', '<p class="muted">Loading users…</p>');
  const data = await api(`/users?${qs}`);
  document.title = 'Admin · Users';
  const sort = params.get('sort') || 'created_at', dir = params.get('dir') || 'desc';
  const th = (key, text, cls = '') => {
    const on = sort === key;
    const nextDir = on && dir === 'desc' ? 'asc' : 'desc';
    return `<th class="${cls}"><button data-sort="${key}" data-dir="${nextDir}" class="${on ? 'on' : ''}">${esc(text)}${on ? (dir === 'desc' ? ' ↓' : ' ↑') : ''}</button></th>`;
  };
  const sel = (name, opts) => `<select name="${name}" aria-label="${name}">${opts.map(([v, t]) => `<option value="${v}"${(params.get(name) || '') === v ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  const html = `
    <h1 class="a-h">Users</h1><p class="a-sub">${num(data.total)} matching · click a row for the full profile and activity timeline.</p>
    <form id="userFilters" class="a-card a-row" style="margin-bottom:12px">
      <input type="search" name="q" placeholder="Search email or name" value="${esc(params.get('q') || '')}" style="flex:1;min-width:200px">
      ${sel('plan', [['', 'Any plan'], ['free', 'Free'], ['pass', 'Pass (active)']])}
      ${sel('status', [['', 'Any status'], ['disabled', 'Disabled'], ['admin', 'Admins']])}
      ${sel('active', [['', 'Any activity'], ['7d', 'Active 7d'], ['30d', 'Active 30d'], ['inactive30', 'Inactive 30d+'], ['never_graded', 'Never graded']])}
      <label class="a-lbl">Signed up from<input type="date" name="from" value="${esc(params.get('from') || '')}"></label>
      <label class="a-lbl">to<input type="date" name="to" value="${esc(params.get('to') || '')}"></label>
      <button class="btn primary">Filter</button>
      <a class="btn" href="#/users">Clear</a>
      <button type="button" class="btn" id="csvBtn">Export CSV</button>
    </form>
    <div class="a-card a-scroll">
      <table class="a-t" id="userTable"><thead><tr>
        ${th('email', 'Email')}${th('name', 'Name')}${th('created_at', 'Signed up')}${th('plan', 'Plan')}${th('gradings', 'Gradings', 'num')}
        ${th('bonus_credits', 'Bonus', 'num')}${th('last_active_at', 'Last active')}<th>Referred by</th>${th('referral_count', 'Referrals', 'num')}${th('cost', 'API cost', 'num')}
      </tr></thead><tbody>
      ${data.users.map((u) => `<tr class="click" data-user="${esc(u.id)}">
        <td><a href="#/user/${esc(u.id)}">${esc(u.email)}</a> ${u.disabled ? '<span class="pill off">disabled</span>' : ''} ${u.isAdmin ? '<span class="pill admin">admin</span>' : ''}</td>
        <td>${esc(u.name || '')}</td><td>${esc(day(u.createdAt))}</td>
        <td><span class="pill ${u.plan === 'pass' ? 'pass' : ''}">${u.plan === 'pass' ? 'Pass' : 'Free'}</span></td>
        <td class="num">${num(u.gradings)}</td><td class="num">${num(u.bonusCredits)}</td><td>${esc(ago(u.lastActiveAt))}</td>
        <td>${esc(u.referredBy || '—')}</td><td class="num">${num(u.referralCount)}</td><td class="num">${usdF(u.cost, 3)}</td>
      </tr>`).join('') || '<tr><td colspan="10" class="a-empty">No users match.</td></tr>'}
      </tbody></table>
    </div>
    <div class="a-row" style="justify-content:center;margin-top:12px">
      <button class="btn sm" data-page="${data.page - 1}" ${data.page <= 1 ? 'disabled' : ''}>← Prev</button>
      <span class="muted">Page ${num(data.page)} of ${num(pages)}</span>
      <button class="btn sm" data-page="${data.page + 1}" ${data.page >= pages ? 'disabled' : ''}>Next →</button>
    </div>`;
  $app.innerHTML = shell('users', html);

  const go = (mutate) => {
    const p = new URLSearchParams(params);
    mutate(p);
    for (const [k, v] of [...p]) if (!v) p.delete(k);
    setParams('/users', p);
  };
  document.getElementById('userFilters').addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    go((p) => { for (const k of ['q', 'plan', 'status', 'active', 'from', 'to']) p.set(k, String(fd.get(k) || '').trim()); p.delete('page'); });
  });
  $app.querySelectorAll('[data-sort]').forEach((b) => b.addEventListener('click', () => go((p) => { p.set('sort', b.dataset.sort); p.set('dir', b.dataset.dir); p.delete('page'); })));
  $app.querySelectorAll('[data-page]').forEach((b) => b.addEventListener('click', () => go((p) => p.set('page', b.dataset.page))));
  $app.querySelectorAll('tr[data-user]').forEach((tr) => tr.addEventListener('click', (e) => { if (!e.target.closest('a')) location.hash = `#/user/${tr.dataset.user}`; }));
  document.getElementById('csvBtn').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const p = new URLSearchParams(qs); p.delete('page'); p.delete('pageSize');
      const res = await api(`/users.csv?${p}`, { raw: true });
      const blob = await res.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `frq-users-${isoDay(new Date())}.csv`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch (err) { handleError(err); } finally { btn.disabled = false; }
  });
}

// ------------------------------------------------------------------ user detail
const TYPE_LABELS = {
  signup: 'Signed up', login: 'Logged in', active: 'Active', referral_signup: 'Referred a signup', paywall_shown: 'Paywall shown',
  checkout_started: 'Started checkout', purchase_completed: 'Purchase completed', refund: 'Refunded', pass_granted: 'Pass granted', pass_revoked: 'Pass revoked',
  bonus_earned: 'Bonus earned', bonus_spent: 'Bonus spent', usage_reset: 'Usage reset', account_disabled: 'Account disabled', account_enabled: 'Account enabled',
  grading_ok: 'Graded', grading_failed: 'Grading failed', grading_pending: 'Grading in progress', generate_ok: 'Generated prompt', generate_failed: 'Generation failed',
  password_reset_requested: 'Asked for password reset', password_reset_completed: 'Reset password',
  demo_view: 'Viewed demo', pricing_view: 'Viewed pricing', landing_view: 'Landing view', seo_view: 'SEO page view',
};
const label = (t) => TYPE_LABELS[t] || t.replace(/^admin_/, 'Admin: ').replace(/_/g, ' ');

function describe(item) {
  const m = item.meta || {};
  if (item.kind === 'grading') {
    const bits = [`${sectionName(m.sectionId)} · ${courseName(m.courseId)}`];
    if (m.score != null && m.maxScore) bits.push(`<b>${m.score}/${m.maxScore}</b>`);
    if (m.mode) bits.push(m.mode); if (m.timed) bits.push('timed');
    if (m.source) bits.push(`via ${m.source}`);
    bits.push(`${num(m.inputTokens)} in / ${num(m.outputTokens)} out tok`);
    if (m.costUsd != null) bits.push(usdF(m.costUsd, 4));
    if (m.durationMs) bits.push(`${(m.durationMs / 1000).toFixed(1)}s`);
    if (m.error) bits.push(`<span class="neg">${esc(m.error)}</span>`);
    let link = '';
    if (m.attemptId) link = ` · <button class="linkish" data-attempt="${esc(m.attemptId)}">View answer + feedback</button>`;
    else if (m.attemptDeleted) link = ' · <span class="muted">answer deleted by user</span>';
    return bits.map((b) => (b.startsWith('<') ? b : esc(b))).join(' · ') + link;
  }
  if (item.kind === 'generate') {
    return esc([`${sectionName(m.sectionId)} · ${courseName(m.courseId)}`, `${num(m.inputTokens)} in / ${num(m.outputTokens)} out tok`, m.costUsd != null ? usdF(m.costUsd, 4) : '', m.error || ''].filter(Boolean).join(' · '));
  }
  if (item.kind === 'payment') return esc(`${m.provider} · ${usd(m.amountCents)}${m.refundedCents ? ` · refunded ${usd(m.refundedCents)}` : ''} · order ${m.orderId}`);
  if (item.kind === 'admin') {
    const { by, ...rest } = m;
    const extra = Object.entries(rest).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' · ');
    return esc(`by ${by}${extra ? ` · ${extra}` : ''}`);
  }
  const safe = Object.entries(m).filter(([k, v]) => v != null && v !== '' && !/ip|hash/i.test(k))
    .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' · ');
  return esc(safe + (item.source && item.source !== 'server' ? ` (${item.source})` : ''));
}

async function viewUser(id) {
  $app.innerHTML = shell('users', '<p class="muted">Loading user…</p>');
  let d, tl;
  try {
    [d, tl] = await Promise.all([api(`/users/${encodeURIComponent(id)}`), api(`/users/${encodeURIComponent(id)}/timeline`)]);
  } catch (err) {
    if (err.status === 404) { $app.innerHTML = shell('users', '<p class="a-msg err">User not found (maybe deleted).</p> <p><a href="#/users">Back to users</a></p>'); return; }
    throw err;
  }
  const u = d.user, us = d.usage, t = d.totals;
  document.title = `Admin · ${u.email}`;
  const passOn = us.plan === 'pass';
  const filterTypes = ['all', 'grading', 'generate', 'payment', 'admin', 'event'];
  const html = `
    <p><a href="#/users">← Users</a></p>
    <div class="a-row" style="justify-content:space-between;align-items:flex-start;margin-bottom:12px">
      <div><h1 class="a-h">${esc(u.email)} ${u.disabled ? '<span class="pill off">disabled</span>' : ''} ${u.isAdmin ? '<span class="pill admin">admin</span>' : ''}</h1>
        <p class="a-sub" style="margin:0">${esc(u.name || 'No name')} · signed up ${esc(dt(u.createdAt))} · last active ${esc(ago(u.lastActiveAt))}</p></div>
      <span class="pill ${passOn ? 'pass' : ''}" style="font-size:13px;padding:4px 12px">${passOn ? `Pass until ${esc(new Date(us.passExpiresAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Los_Angeles' }))}` : 'Free plan'}</span>
    </div>

    <div class="a-tiles">
      <div class="a-tile"><div class="k">Gradings left now</div><div class="v">${num(us.gradingsLeft)}</div><div class="s">${passOn ? `${num(us.usedToday)}/${num(us.dailyCap)} today · ${num(us.usedThisWeek)}/${num(us.weeklyCap)} week · ${num(us.seasonUsed)}/${num(us.seasonCap)} season` : `${num(us.freeUsed)}/${num(us.freeLimit)} free used`} · ${num(us.bonusCredits)} bonus</div></div>
      <div class="a-tile"><div class="k">Gradings (all-time)</div><div class="v">${num(t.gradings)}</div><div class="s">${num(t.failed)} failed · ${num(t.generations)} prompts generated</div></div>
      <div class="a-tile"><div class="k">Avg score</div><div class="v">${pct(t.avg_pct)}</div></div>
      <div class="a-tile"><div class="k">Est. API cost</div><div class="v">${usdF(t.cost, 3)}</div><div class="s">${num(t.tin)} in / ${num(t.tout)} out tokens</div></div>
    </div>

    <div class="a-grid two">
      <div class="a-card"><h2>Account</h2>
        <dl class="kv">
          <dt>User ID</dt><dd class="mono">${esc(u.id)}</dd>
          <dt>Plan</dt><dd>${passOn ? 'Exam Season Pass' : 'Free'}${u.rawPlan === 'pass' && !passOn ? ' (pass expired)' : ''}</dd>
          <dt>Pass expires</dt><dd>${esc(u.planExpiresAt ? dt(u.planExpiresAt) : '—')}</dd>
          <dt>Usage counted since</dt><dd>${esc(u.usageResetAt ? dt(u.usageResetAt) : 'signup')}</dd>
          <dt>Last login</dt><dd>${esc(dt(u.lastLoginAt))}</dd>
          <dt>Payment customer</dt><dd class="mono">${esc(u.paymentProvider ? `${u.paymentProvider} · ${u.paymentCustomerId || '—'}` : '—')}</dd>
          <dt>Referral code</dt><dd class="mono">${esc(u.referralCode || '—')}</dd>
          <dt>Referred by</dt><dd>${d.referral.referredBy ? `<a href="#/user/${esc(d.referral.referredBy.id)}">${esc(d.referral.referredBy.email)}</a>${d.referral.rewardedAt ? ` · rewarded ${esc(day(d.referral.rewardedAt))}` : ' · not yet rewarded'}` : '—'}</dd>
          <dt>Referred (${num(d.referral.referred.length)})</dt><dd>${d.referral.referred.length ? d.referral.referred.map((r) => `<a href="#/user/${esc(r.id)}">${esc(r.email)}</a>${r.referral_rewarded_at ? ' ✓' : ''}`).join(', ') : '—'}</dd>
        </dl>
      </div>
      <div class="a-card"><h2>Actions</h2>
        <div class="actions">
          <div class="a-row">${passOn
            ? '<button class="btn" data-act="revoke_pass">Revoke pass</button>'
            : '<button class="btn primary" data-act="grant_pass">Grant pass</button><label class="a-lbl">Paid ($, optional)<input type="number" id="grantAmt" min="0" step="0.01" placeholder="0" style="width:90px"></label>'}
          </div>
          <div class="a-row"><input type="number" id="bonusAmt" min="1" max="100" value="3" aria-label="Bonus amount">
            <button class="btn" data-act="add_bonus">Add bonus gradings</button><button class="btn" data-act="remove_bonus">Remove</button></div>
          <div class="a-row"><button class="btn" data-act="reset_usage">Reset usage counter</button>
            ${u.disabled ? '<button class="btn" data-act="enable">Enable account</button>' : '<button class="btn danger" data-act="disable">Disable account</button>'}</div>
          <div class="a-row"><input type="text" id="actNote" placeholder="Note for the audit log (optional)" maxlength="200" style="flex:1"></div>
          <div class="a-row" style="border-top:1px solid var(--line);padding-top:10px"><button class="btn danger" data-act="delete">Delete account permanently…</button></div>
        </div>
      </div>
    </div>

    <div class="a-grid two">
      <div class="a-card"><h2>Payments</h2>
        ${d.payments.length ? `<table class="a-t"><thead><tr><th>Date</th><th>Provider</th><th>Status</th><th class="num">Amount</th><th class="num">Refunded</th></tr></thead><tbody>${
          d.payments.map((p) => `<tr><td>${esc(day(p.created_at))}</td><td>${esc(p.provider)} <span class="muted mono">${esc(String(p.provider_order_id).slice(0, 14))}</span></td><td>${esc(p.status)}</td><td class="num">${usd(p.amount_cents)}</td><td class="num">${p.refunded_cents ? usd(p.refunded_cents) : '—'}</td></tr>`).join('')
        }</tbody></table>` : '<div class="a-empty">No payments.</div>'}
      </div>
      <div class="a-card"><h2>Admin actions on this user</h2>
        ${d.adminActions.length ? `<table class="a-t"><tbody>${d.adminActions.slice(0, 15).map((a) => `<tr><td class="muted">${esc(dt(a.created_at))}</td><td>${esc(a.action)}</td><td class="muted">${esc(a.admin_email)}</td></tr>`).join('')}</tbody></table>` : '<div class="a-empty">None.</div>'}
      </div>
    </div>

    <div class="a-card">
      <div class="a-row" style="justify-content:space-between"><h2>Activity timeline (${num(tl.items.length)})</h2>
        <div class="a-row">${filterTypes.map((f) => `<button class="btn sm" data-tlf="${f}">${f}</button>`).join('')}</div></div>
      <ul class="tl" id="tl"></ul>
    </div>`;
  $app.innerHTML = shell('users', html);

  const renderTl = (f) => {
    const items = f === 'all' ? tl.items : tl.items.filter((i) => i.kind === f);
    document.getElementById('tl').innerHTML = items.map((i) => {
      const cls = i.type.endsWith('failed') ? 'fail' : i.kind;
      return `<li><span class="t">${esc(dt(i.at))}</span><span class="ty ${cls}">${esc(label(i.type))}</span><span class="m">${describe(i)}</span></li>`;
    }).join('') || '<li class="a-empty">Nothing here.</li>';
    $app.querySelectorAll('[data-tlf]').forEach((b) => b.classList.toggle('primary', b.dataset.tlf === f));
  };
  renderTl('all');
  $app.querySelectorAll('[data-tlf]').forEach((b) => b.addEventListener('click', () => renderTl(b.dataset.tlf)));
  document.getElementById('tl').addEventListener('click', (e) => { const b = e.target.closest('[data-attempt]'); if (b) openAttempt(b.dataset.attempt); });

  $app.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', async () => {
    const act = b.dataset.act;
    const note = document.getElementById('actNote').value.trim();
    if (act === 'delete') return confirmDelete(u, note);
    const body = { action: act, note };
    if (act === 'add_bonus' || act === 'remove_bonus') body.amount = Number(document.getElementById('bonusAmt').value);
    if (act === 'grant_pass') body.amountCents = Math.round(Number(document.getElementById('grantAmt')?.value || 0) * 100);
    const words = {
      grant_pass: `Grant the Exam Season Pass to ${u.email}?${body.amountCents ? ` Records a manual payment of ${usd(body.amountCents)}.` : ''}`,
      revoke_pass: `Revoke the pass from ${u.email}? They go back to the free plan. (This does not refund money in Polar.)`,
      add_bonus: `Add ${body.amount} bonus gradings to ${u.email}?`,
      remove_bonus: `Remove up to ${body.amount} bonus gradings from ${u.email}?`,
      reset_usage: `Reset ${u.email}'s usage counter? Free gradings and today's count restart from zero.`,
      disable: `Disable ${u.email}? They're signed out and can't log in or grade until re-enabled.`,
      enable: `Re-enable ${u.email}?`,
    };
    if (!window.confirm(words[act] || 'Are you sure?')) return;
    b.disabled = true;
    try {
      await api(`/users/${encodeURIComponent(u.id)}/actions`, { method: 'POST', body });
      toast('Done.');
      await viewUser(u.id);
    } catch (err) { b.disabled = false; handleError(err); }
  }));
}

function confirmDelete(u, note) {
  const m = modal(`<h2>Delete ${esc(u.email)}?</h2>
    <p class="a-sub">This permanently deletes the account, all saved answers and feedback, usage history, events and payment records in this app. It can't be undone. It does <b>not</b> refund or cancel anything in Polar.</p>
    <p class="a-sub">Type the email to confirm:</p>
    <form id="delForm"><input type="text" id="delEmail" autocomplete="off" style="width:100%" placeholder="${esc(u.email)}">
      <div class="a-row" style="margin-top:12px;justify-content:flex-end"><button type="button" class="btn" data-close>Cancel</button><button class="btn danger" id="delGo" disabled>Delete permanently</button></div>
      <p id="delErr" class="a-msg err" hidden></p></form>`, { small: true });
  const input = m.el.querySelector('#delEmail'), go = m.el.querySelector('#delGo');
  input.focus();
  input.addEventListener('input', () => { go.disabled = input.value.trim().toLowerCase() !== u.email; });
  m.el.querySelector('#delForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    go.disabled = true;
    try {
      await api(`/users/${encodeURIComponent(u.id)}`, { method: 'DELETE', body: { confirmEmail: input.value.trim(), note } });
      m.close();
      toast('Account deleted.');
      location.hash = '#/users';
    } catch (err) {
      const box = m.el.querySelector('#delErr');
      box.textContent = err.message; box.hidden = false; go.disabled = false;
    }
  });
}

async function openAttempt(id) {
  const m = modal('<p class="muted">Loading…</p>');
  try {
    const { attempt: a, user } = await api(`/attempts/${encodeURIComponent(id)}`);
    const p = a.prompt || {}, g = a.grade || {};
    const box = m.el.querySelector('.box');
    box.innerHTML = `<button class="btn sm x" data-close>Close</button>
      <h2>${esc(sectionName(a.sectionId))} · ${esc(courseName(a.courseId))} — ${esc(user.email)}</h2>
      <p class="a-sub">${esc(dt(a.createdAt))} · ${esc(a.mode || 'normal')} mode${a.timed ? ` · timed (${mmss(a.timeUsedSec)} of ${mmss(a.timeLimitSec)})` : ''}${a.imported ? ' · imported from guest history' : ''}. Viewing this is recorded in the audit log.</p>
      <h2>Prompt: ${esc(p.title || '')}</h2>
      <div class="essay">${esc([p.directions, p.prompt, ...(p.parts || []).map((x) => `${x.label} ${x.text}`)].filter(Boolean).join('\n\n'))}</div>
      ${(p.stimulus || []).length ? `<p class="a-sub" style="margin-top:6px">${num(p.stimulus.length)} source(s) attached: ${esc(p.stimulus.map((s) => s.label).join(', '))}</p>` : ''}
      <h2 style="margin-top:14px">Student answer (${num(String(a.response || '').split(/\s+/).filter(Boolean).length)} words)</h2>
      <div class="essay">${esc(a.response || '')}</div>
      <h2 style="margin-top:14px">AI feedback: ${esc(g.score)}/${esc(g.maxScore)} · ${esc(g.performanceLevel || '')}</h2>
      ${g.summary ? `<p>${esc(g.summary)}</p>` : ''}
      <table class="a-t"><thead><tr><th>Criterion</th><th class="num">Points</th><th>Why</th></tr></thead><tbody>${
        (g.rubric || []).map((r) => `<tr><td>${esc(r.criterion)}</td><td class="num">${esc(r.earned)}/${esc(r.possible)}</td><td>${esc(r.explanation)}</td></tr>`).join('')}</tbody></table>
      ${(g.strengths || []).length ? `<h2 style="margin-top:14px">Strengths</h2><ul>${g.strengths.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>` : ''}
      ${(g.improvements || []).length ? `<h2>Improvements</h2><ul>${g.improvements.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>` : ''}
      ${g.revisedResponse ? `<h2>Upgraded version</h2><div class="essay">${esc(g.revisedResponse)}</div>` : ''}`;
  } catch (err) {
    m.el.querySelector('.box').innerHTML = `<button class="btn sm x" data-close>Close</button><p class="a-msg err">${esc(err.status === 404 ? 'This answer no longer exists.' : err.message)}</p>`;
  }
}

// ------------------------------------------------------------------ audit log
async function viewAudit(params) {
  const page = Math.max(1, Number(params.get('page')) || 1);
  $app.innerHTML = shell('audit', '<p class="muted">Loading…</p>');
  const d = await api(`/audit?page=${page}`);
  document.title = 'Admin · Audit log';
  const html = `<h1 class="a-h">Audit log</h1><p class="a-sub">Every admin view of user data and every admin change. Newest first.</p>
    <div class="a-card a-scroll"><table class="a-t"><thead><tr><th>When</th><th>Admin</th><th>Action</th><th>User</th><th>Details</th></tr></thead><tbody>${
      d.items.map((a) => `<tr><td class="muted">${esc(dt(a.created_at))}</td><td>${esc(a.admin_email)}</td><td>${esc(a.action)}</td>
        <td>${a.target_email ? `<a href="#/user/${esc(a.target_user_id)}">${esc(a.target_email)}</a>` : a.target_user_id ? '<span class="muted">deleted user</span>' : '—'}</td>
        <td class="mono muted">${esc(a.details && Object.keys(a.details).length ? JSON.stringify(a.details) : '')}</td></tr>`).join('') || '<tr><td colspan="5" class="a-empty">Nothing yet.</td></tr>'
    }</tbody></table></div>
    <div class="a-row" style="justify-content:center;margin-top:12px">
      ${page > 1 ? `<a class="btn sm" href="#/audit?page=${page - 1}">← Newer</a>` : ''}
      <span class="muted">Page ${page}</span>
      ${d.items.length === 100 ? `<a class="btn sm" href="#/audit?page=${page + 1}">Older →</a>` : ''}
    </div>`;
  $app.innerHTML = shell('audit', html);
}

// ------------------------------------------------------------------ boot
async function boot() {
  if (!token()) return notFound();
  try {
    me = await api('/me');
    $app.className = '';
    route();
  } catch (err) { me = null; handleError(err); }
}
window.addEventListener('hashchange', route);
boot();
