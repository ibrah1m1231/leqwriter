import { CATEGORIES, COURSES, SECTIONS, getSection, getVariants, resolveSpec } from './data.js';
import {
  $, $$, esc, fmtTime, timeAgo, wordCount, storage, toast, scoreColor, ring,
  renderDiff, renderAnnotated, confetti, countUp,
} from './util.js';

// =========================================================================
// State
// =========================================================================
const KEYS = { auth: 'frq.auth', session: 'frq.session', guest: 'frq.guestAttempts', prefs: 'frq.prefs', welcomed: 'frq.welcomed', ref: 'frq.ref', utm: 'frq.utm' };
const state = {
  auth: storage.get(KEYS.auth),
  config: null,
  me: null, // { usage, referral, payments, billing } from /api/me — display only; the server enforces every limit
  session: storage.get(KEYS.session),
  cache: new Map(),
  homeCat: 'all',
};
let cleanups = [];
const onLeave = (fn) => cleanups.push(fn);
const hueOf = (section) => CATEGORIES.find((c) => c.id === section.category)?.hue ?? 265;
const saveSession = () => (state.session ? storage.set(KEYS.session, state.session) : storage.del(KEYS.session));
const aiMode = () => state.config?.ai?.mode || 'server';
const reduceMotionQ = matchMedia('(prefers-reduced-motion: reduce)');

// =========================================================================
// API
// =========================================================================
async function api(path, { method = 'GET', body, raw = false } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (state.auth?.token) headers.Authorization = `Bearer ${state.auth.token}`;
  const res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  if (raw) return res;
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && state.auth && !path.startsWith('/api/auth/')) { logout(true); }
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status, code: data.code, usage: data.usage });
  return data;
}

// =========================================================================
// Router
// =========================================================================
const view = $('#view');

function route() {
  cleanups.forEach((fn) => { try { fn(); } catch { /* ignore */ } });
  cleanups = [];
  closeModal();
  const [hash, query = ''] = (location.hash.replace(/^#/, '') || '/').split('?');
  const parts = hash.split('/').filter(Boolean);
  const params = new URLSearchParams(query);
  $$('.nav-links a').forEach((a) => a.classList.toggle('active',
    (a.dataset.nav === 'history' && parts[0] === 'history') || (a.dataset.nav === 'home' && parts[0] !== 'history')));

  window.scrollTo({ top: 0, behavior: 'instant' });

  if (!parts.length) viewHome();
  else if (parts[0] === 'practice' && parts[1]) viewSetup(parts[1]);
  else if (parts[0] === 'write') viewWrite();
  else if (parts[0] === 'result' && parts[1]) viewResult(parts[1]);
  else if (parts[0] === 'history') viewHistory();
  else if (parts[0] === 'account') viewAccount(params);
  else if (parts[0] === 'reset') viewReset(params);
  else { location.hash = '#/'; return; }
  enterAnim(view);
}

// Route entrance: a short opacity/transform fade on the first few blocks via the Web Animations API.
// (Replaces a class toggle that forced a synchronous reflow of the old page on every navigation.)
function enterAnim(root) {
  if (reduceMotionQ.matches) return;
  [...root.children].slice(0, 4).forEach((el, i) => el.animate(
    [{ opacity: 0, transform: 'translate3d(0, 10px, 0)' }, { opacity: 1, transform: 'none' }],
    { duration: 240, delay: i * 40, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'backwards' },
  ));
}
window.addEventListener('hashchange', route);

// =========================================================================
// Nav / auth
// =========================================================================
// Which Pass limit is the tightest right now: 'today', 'this week' or 'this season'. Bonus gradings are on top
// of the day and week limits (server/usage.js), so gradingsLeft can be higher than the day's count.
function passWindow(u) {
  const passLeft = Math.min(u.leftToday ?? 0, u.leftThisWeek ?? 0, u.seasonLeft ?? 0);
  if (u.seasonLeft === passLeft && u.seasonLeft < Math.min(u.leftToday, u.leftThisWeek) + (u.bonusCredits || 0)) return 'this season';
  return u.leftThisWeek < u.leftToday ? 'this week' : 'today';
}
const passLeftText = (u) => `${u.gradingsLeft} grading${u.gradingsLeft === 1 ? '' : 's'} left ${passWindow(u)}`;

function usagePill() {
  const u = state.me?.usage;
  if (!u) return '';
  // The words in .pill-long are hidden on small phones, leaving e.g. "3 left".
  const label = u.plan === 'pass'
    ? `${u.gradingsLeft} left<span class="pill-long"> ${passWindow(u)}</span>`
    : `${u.gradingsLeft}<span class="pill-long"> free grading${u.gradingsLeft === 1 ? '' : 's'}</span> left`;
  const cls = u.plan === 'pass' ? (u.gradingsLeft ? 'pass' : 'pass empty') : u.gradingsLeft ? '' : 'empty';
  return `<a class="usage-pill ${cls}" href="#/account" title="Your plan and usage">${u.plan === 'pass' ? '<b>PASS</b>' : ''}${label}</a>`;
}

function renderNav() {
  const el = $('#navUser');
  if (state.auth?.user) {
    const u = state.auth.user;
    const showUpgrade = state.me && state.me.usage.plan !== 'pass' && state.me.billing?.available;
    el.innerHTML = `
      ${usagePill()}
      ${showUpgrade ? '<button class="btn btn-primary btn-sm upgrade-btn" id="navUpgrade">Get Pass</button>' : ''}
      <div class="user-chip">
        <button class="avatar" id="userBtn" aria-label="Account menu" aria-haspopup="true">${esc(u.name.trim()[0]?.toUpperCase() || '?')}</button>
        <span class="uname">${esc(u.name)}</span>
        <div class="menu" id="userMenu">
          <div class="menu-email">${esc(u.email)}</div>
          <a href="#/account">Account & plan</a>
          <a href="#/account">Invite friends (+${state.config?.plans?.referralBonus ?? 3} gradings)</a>
          <a href="#/history">My history</a>
          ${u.isAdmin ? '<a href="/admin">Admin dashboard</a>' : ''}
          <button id="logoutBtn">Log out</button>
        </div>
      </div>`;
    $('#userBtn').onclick = (e) => { e.stopPropagation(); $('#userMenu').classList.toggle('open'); };
    $('#logoutBtn').onclick = () => logout();
    $('#navUpgrade')?.addEventListener('click', () => openPaywall({ reason: 'nav' }));
  } else {
    el.innerHTML = `<button class="btn btn-ghost btn-sm" id="loginBtn">Log in</button>
      <button class="btn btn-primary btn-sm" id="signupBtn">Sign up free</button>`;
    $('#loginBtn').onclick = () => openAuth('login');
    $('#signupBtn').onclick = () => openAuth('register');
  }
}
document.addEventListener('click', () => $('#userMenu')?.classList.remove('open'));

const MAX_RESPONSE_CHARS = 40000; // same limit as the server (server/app.js)

async function refreshMe() {
  if (!state.auth) { state.me = null; return null; }
  try {
    state.me = await api('/api/me');
    state.auth.user = state.me.user;
    storage.set(KEYS.auth, state.auth);
  } catch { /* offline or logged out */ }
  renderNav();
  return state.me;
}
// Usage can change in another tab or device (or after paying in Polar's tab): refresh when the user comes back.
let lastMeRefresh = 0;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !state.auth || Date.now() - lastMeRefresh < 15000) return;
  lastMeRefresh = Date.now();
  refreshMe();
});

function logout(expired = false) {
  state.auth = null;
  state.me = null;
  storage.del(KEYS.auth);
  state.cache.clear();
  renderNav();
  toast(expired ? 'Your session expired — please log in again.' : 'Logged out.');
  if (!expired) route();
}

async function afterLogin(data, { isNew = false, message = '' } = {}) {
  state.auth = { token: data.token, user: data.user };
  storage.set(KEYS.auth, state.auth);
  storage.set(KEYS.welcomed, true);
  if (isNew) storage.del(KEYS.ref);
  closeModal();
  await refreshMe();
  const guest = storage.get(KEYS.guest, []);
  if (guest.length) {
    try {
      const { imported } = await api('/api/attempts/import', { method: 'POST', body: { attempts: guest } });
      storage.del(KEYS.guest);
      if (imported) toast(`Moved ${imported} guest attempt${imported > 1 ? 's' : ''} into your account.`);
    } catch (e) { toast(`Couldn't sync guest history: ${e.message}`, 'error'); }
  }
  const left = state.me?.usage?.gradingsLeft;
  toast(message || (isNew ? `Welcome, ${data.user.name.split(' ')[0]}! You have ${left ?? 3} free gradings.` : `Welcome back, ${data.user.name.split(' ')[0]}!`));
  const after = state.afterAuth;
  state.afterAuth = null;
  if (after) after(); else route();
}

// =========================================================================
// Modals
// =========================================================================
let modalSeq = 0;
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
function openModal(inner, { onClose } = {}) {
  const root = $('#modalRoot');
  const opener = document.activeElement;
  root.innerHTML = `<div class="modal-back"><div class="modal glass" role="dialog" aria-modal="true" tabindex="-1">${inner}</div></div>`;
  const back = $('.modal-back', root);
  const el = $('.modal', root);
  // Screen readers announce the dialog by its heading (re-applied when a modal re-renders itself, e.g. auth tabs).
  const label = () => {
    const h = el.querySelector('h1, h2, h3');
    if (!h) return el.removeAttribute('aria-labelledby');
    if (!h.id) h.id = `modalTitle${++modalSeq}`;
    el.setAttribute('aria-labelledby', h.id);
  };
  label();
  const mo = new MutationObserver(label);
  mo.observe(el, { childList: true });
  const onKey = (e) => {
    if (!root.contains(el)) { document.removeEventListener('keydown', onKey); mo.disconnect(); return; } // replaced or cleared
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key !== 'Tab') return;
    const f = $$(FOCUSABLE, el).filter((x) => x.offsetParent !== null);
    if (!f.length) { e.preventDefault(); el.focus(); return; }
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === el)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  document.addEventListener('keydown', onKey);
  const close = () => {
    document.removeEventListener('keydown', onKey);
    mo.disconnect();
    root.innerHTML = '';
    onClose?.();
    if (opener && opener.isConnected && typeof opener.focus === 'function') opener.focus();
  };
  back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
  $$('[data-close]', root).forEach((b) => (b.onclick = close));
  setTimeout(() => { if (root.contains(el) && !el.contains(document.activeElement)) el.focus(); }, 60);
  return { el, close };
}
function closeModal() { $('#modalRoot').innerHTML = ''; }

function confirmModal({ title, body, ok = 'Continue', cancel = 'Cancel', danger = false }) {
  return new Promise((resolve) => {
    const m = openModal(`
      <h2>${esc(title)}</h2><p class="sub">${esc(body)}</p>
      <div style="display:flex;gap:10px">
        <button class="btn btn-ghost" data-act="no" style="flex:1">${esc(cancel)}</button>
        <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-act="yes" style="flex:1">${esc(ok)}</button>
      </div>`, { onClose: () => resolve(false) });
    $('[data-act="no"]', m.el).onclick = () => { m.close(); };
    $('[data-act="yes"]', m.el).onclick = () => { $('#modalRoot').innerHTML = ''; resolve(true); };
  });
}

function openAuth(mode = 'login', { welcome = false, reason = '', then = null } = {}) {
  if (then) state.afterAuth = then;
  const render = (m) => {
    const isReg = m === 'register';
    return `
      <button class="icon-btn close" data-close aria-label="Close">✕</button>
      <div class="eyebrow">${welcome ? 'Welcome to FRQ Studio' : isReg ? 'Create a free account' : 'Welcome back'}</div>
      <h2 style="margin-top:8px">${isReg ? `Get ${state.config?.plans?.freeGradings ?? 3} free gradings` : 'Log in to your account'}</h2>
      <p class="sub">${esc(reason) || (isReg ? 'No card needed. Your essays, scores and feedback are saved to your account.' : 'Pick up where you left off.')}</p>
      <div class="seg auth-tabs" id="authSeg"><span class="seg-ink"></span>
        <button type="button" data-m="login" class="${!isReg ? 'active' : ''}">Log in</button>
        <button type="button" data-m="register" class="${isReg ? 'active' : ''}">Sign up</button>
      </div>
      <form id="authForm" novalidate>
        ${isReg ? '<div class="field"><label for="aName">Name</label><input class="input" id="aName" autocomplete="name" placeholder="Your name" required></div>' : ''}
        <div class="field"><label for="aEmail">Email</label><input class="input" id="aEmail" type="email" autocomplete="email" placeholder="you@school.edu" required></div>
        <div class="field"><label for="aPass">Password</label><input class="input" id="aPass" type="password" autocomplete="${isReg ? 'new-password' : 'current-password'}" placeholder="${isReg ? 'At least 8 characters' : '••••••••'}" required></div>
        <div class="form-err" role="alert" id="authErr"></div>
        <button class="btn btn-primary btn-lg" type="submit">${isReg ? 'Create account' : 'Log in'}</button>
      </form>
      ${!isReg ? '<p class="alt" style="font-size:13px;margin-top:10px"><a href="#" id="forgotLink">Forgot your password?</a></p>' : ''}
      ${isReg ? '<p class="alt" style="font-size:12px">By signing up you confirm you\'re 13 or older (under 18: with a parent\'s or guardian\'s permission) and agree to the <a href="/terms" target="_blank">Terms</a> and <a href="/privacy" target="_blank">Privacy Policy</a>.</p>' : ''}
      <div class="divider">or</div>
      <button class="btn btn-ghost" data-close>Just browse for now</button>`;
  };
  const m = openModal(render(mode), { onClose: () => { storage.set(KEYS.welcomed, true); state.afterAuth = null; } });
  const wire = (cur) => {
    const seg = $('#authSeg', m.el);
    placeInk(seg);
    $$('[data-m]', seg).forEach((b) => (b.onclick = () => { m.el.innerHTML = render(b.dataset.m); $$('[data-close]', m.el).forEach((x) => (x.onclick = m.close)); wire(b.dataset.m); }));
    const forgot = $('#forgotLink', m.el);
    if (forgot) forgot.onclick = (e) => { e.preventDefault(); openForgot($('#aEmail', m.el).value); };
    $('#authForm', m.el).onsubmit = async (e) => {
      e.preventDefault();
      const btn = $('button[type=submit]', m.el);
      const err = $('#authErr', m.el);
      err.textContent = '';
      btn.disabled = true; btn.textContent = 'One sec…';
      try {
        const body = { email: $('#aEmail', m.el).value, password: $('#aPass', m.el).value };
        if (cur === 'register') Object.assign(body, { name: $('#aName', m.el).value, ref: storage.get(KEYS.ref) || undefined, utm: storage.get(KEYS.utm) || undefined });
        const data = await api(cur === 'register' ? '/api/auth/register' : '/api/auth/login', { method: 'POST', body });
        await afterLogin(data, { isNew: cur === 'register' });
      } catch (ex) {
        err.textContent = ex.message;
        btn.disabled = false; btn.textContent = cur === 'register' ? 'Create account' : 'Log in';
      }
    };
    setTimeout(() => $('input', m.el)?.focus(), 50);
  };
  wire(mode);
}

// "Forgot password?" → emails a one-time link to #/reset?token=… (see viewReset).
function openForgot(prefill = '') {
  const auth = state.config?.auth;
  if (auth && !auth.passwordReset) {
    return openModal(`<button class="icon-btn close" data-close aria-label="Close">✕</button>
      <h2>Reset your password</h2>
      <p class="sub">Password reset by email isn't switched on yet. ${auth.supportEmail ? `Email <b>${esc(auth.supportEmail)}</b> from your account email and we'll help.` : "Contact support and we'll help."}</p>
      <button class="btn btn-ghost" data-close>Close</button>`);
  }
  const m = openModal(`<button class="icon-btn close" data-close aria-label="Close">✕</button>
    <div class="eyebrow">Forgot your password?</div>
    <h2 style="margin-top:8px">Get a reset link</h2>
    <p class="sub">Enter your account email. If there's an account for it, we'll email you a link to choose a new password.</p>
    <form id="forgotForm" novalidate>
      <div class="field"><label for="fEmail">Email</label><input class="input" id="fEmail" type="email" autocomplete="email" placeholder="you@school.edu" required value="${esc(prefill)}"></div>
      <div class="form-err" role="alert" id="fErr"></div>
      <button class="btn btn-primary btn-lg" type="submit">Send reset link</button>
    </form>
    <p class="alt" style="font-size:13px;margin-top:10px"><a href="#" id="backToLogin">Back to log in</a></p>`);
  $('#backToLogin', m.el).onclick = (e) => { e.preventDefault(); openAuth('login'); };
  $('#forgotForm', m.el).onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('button[type=submit]', m.el);
    const err = $('#fErr', m.el);
    err.textContent = '';
    btn.disabled = true; btn.textContent = 'Sending…';
    const email = $('#fEmail', m.el).value.trim();
    try {
      const r = await api('/api/auth/forgot', { method: 'POST', body: { email } });
      m.el.innerHTML = `<button class="icon-btn close" data-close aria-label="Close">✕</button>
        <h2>Check your email</h2>
        <p class="sub">If there's an FRQ Studio account for <b>${esc(email)}</b>, a reset link is on its way. It works once and expires in ${Number(r.minutes) || 60} minutes. Check your spam folder if it isn't there in a couple of minutes.</p>
        <button class="btn btn-ghost" data-close>Done</button>`;
      $$('[data-close]', m.el).forEach((b) => (b.onclick = m.close));
    } catch (ex) {
      err.textContent = ex.message;
      btn.disabled = false; btn.textContent = 'Send reset link';
    }
  };
  setTimeout(() => $('#fEmail', m.el)?.focus(), 50);
  return m;
}

function viewReset(params) {
  const token = params.get('token') || '';
  // Drop the token from the address bar and history once it has been read.
  if (token) history.replaceState(null, '', `${location.pathname}#/reset`);
  if (!token) {
    view.innerHTML = `<div class="reset-page"><div class="card glass reset-card">
      <h1>Reset link missing</h1>
      <p class="muted">Open the link from your reset email again, or ask for a new one.</p>
      <button class="btn btn-primary" id="rNew">Send a new link</button></div></div>`;
    $('#rNew').onclick = () => openForgot();
    return;
  }
  view.innerHTML = `<div class="reset-page"><div class="card glass reset-card">
    <div class="eyebrow">Account</div>
    <h1>Choose a new password</h1>
    <p class="muted">Saving it signs you out on every other device.</p>
    <form id="resetForm" novalidate>
      <div class="field"><label for="rPass">New password</label><input class="input" id="rPass" type="password" autocomplete="new-password" placeholder="At least 8 characters" required></div>
      <div class="field"><label for="rPass2">Type it again</label><input class="input" id="rPass2" type="password" autocomplete="new-password" required></div>
      <div class="form-err" role="alert" id="rErr"></div>
      <button class="btn btn-primary btn-lg" type="submit">Save new password</button>
    </form></div></div>`;
  $('#resetForm').onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('#resetForm button[type=submit]');
    const err = $('#rErr');
    const p1 = $('#rPass').value, p2 = $('#rPass2').value;
    err.textContent = '';
    if (p1.length < 8) { err.textContent = 'Password must be at least 8 characters.'; return; }
    if (p1 !== p2) { err.textContent = "The two passwords don't match."; return; }
    btn.disabled = true; btn.textContent = 'Saving…';
    try {
      const data = await api('/api/auth/reset', { method: 'POST', body: { token, password: p1 } });
      state.afterAuth = () => { location.hash = '#/account'; };
      await afterLogin(data, { message: 'Password updated. You\'re logged in.' });
    } catch (ex) {
      err.innerHTML = `${esc(ex.message)}${ex.code === 'reset_invalid' ? ' <a href="#" id="rAgain">Send a new link</a>' : ''}`;
      $('#rAgain')?.addEventListener('click', (ev) => { ev.preventDefault(); openForgot(); });
      btn.disabled = false; btn.textContent = 'Save new password';
    }
  };
  setTimeout(() => $('#rPass')?.focus(), 50);
}

// Segmented-control / tab "ink" indicator
function placeInk(container) {
  const ink = $('.seg-ink, .tab-ink', container);
  const active = $('button.active', container);
  if (!ink || !active) return;
  // Position with transform (composited); only the size is set directly.
  const x = active.offsetLeft, y = active.offsetTop, w = active.offsetWidth, h = active.offsetHeight;
  ink.style.width = `${w}px`;
  ink.style.height = `${h}px`;
  ink.style.transform = `translate3d(${x}px, ${y}px, 0)`;
}

// 3D tilt + spotlight (one style write per frame, rect cached on enter)
const canHover = matchMedia('(hover: hover) and (pointer: fine)').matches;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
function tilt(el, max = 4) {
  if (!canHover || reduceMotion) return;
  let rect = null, raf = 0, x = 0.5, y = 0.5;
  const paint = () => {
    raf = 0;
    el.style.setProperty('--mx', `${x * 100}%`);
    el.style.setProperty('--my', `${y * 100}%`);
    el.style.transform = `perspective(1000px) rotateX(${(0.5 - y) * max}deg) rotateY(${(x - 0.5) * max}deg) translate3d(0, -4px, 0)`;
  };
  // will-change only while hovered, so 20+ cards don't each hold a GPU layer all the time
  el.addEventListener('mouseenter', () => { rect = el.getBoundingClientRect(); el.style.willChange = 'transform'; });
  el.addEventListener('mousemove', (e) => {
    if (!rect) rect = el.getBoundingClientRect();
    x = (e.clientX - rect.left) / rect.width; y = (e.clientY - rect.top) / rect.height;
    if (!raf) raf = requestAnimationFrame(paint);
  }, { passive: true });
  el.addEventListener('mouseleave', () => { if (raf) cancelAnimationFrame(raf); raf = 0; rect = null; el.style.transform = ''; el.style.willChange = ''; });
}

// Cursor glow (transform only, at most once per frame)
const glow = $('.cursor-glow');
if (canHover && !reduceMotion) {
  let gx = 0, gy = 0, graf = 0;
  window.addEventListener('pointermove', (e) => {
    gx = e.clientX; gy = e.clientY;
    if (!graf) graf = requestAnimationFrame(() => { graf = 0; glow.style.transform = `translate3d(${gx}px, ${gy}px, 0)`; });
  }, { passive: true });
} else glow.style.display = 'none';

// Hide the cursor glow under full-screen overlays/modals and in hidden tabs
const syncBg = () => document.body.classList.toggle('bg-paused', document.hidden || Boolean(document.querySelector('.overlay, .modal-back')));
new MutationObserver(syncBg).observe(document.body, { childList: true });
new MutationObserver(syncBg).observe($('#modalRoot'), { childList: true });
document.addEventListener('visibilitychange', syncBg);

// =========================================================================
// HOME
// =========================================================================
function viewHome() {
  const s = state.session;
  const resume = s?.prompt ? (() => {
    const sec = getSection(s.sectionId);
    return `<div class="resume-banner glass">
      <span class="dot"></span>
      <div class="grow"><b>Unfinished ${esc(sec?.abbr || '')} draft</b><div class="muted" style="font-size:13px">${esc(s.prompt.title)} · ${wordCount(s.response || '')} words · ${COURSES[s.courseId]?.short || ''}</div></div>
      <button class="btn btn-ghost btn-sm" id="discardDraft">Discard</button>
      <a class="btn btn-primary btn-sm" href="#/write">Resume →</a>
    </div>`;
  })() : '';

  view.innerHTML = `
    <section class="hero">
      <div class="pill"><b>AP</b> Graded on College Board-style rubrics</div>
      <h1>Write the <span class="serif word-rotator" id="rot"><span>LEQ</span></span>.<br><span class="grad-text">Get graded in seconds.</span></h1>
      <p class="lead">Timed AP free-response practice for every course. Pick a question type, get a real past-exam or fresh AI prompt, write it — then see your score, rubric breakdown, and an upgraded version of <em>your</em> essay.</p>
      <div style="display:flex;gap:10px;justify-content:center;margin-top:30px;flex-wrap:wrap">
        <button class="btn btn-primary btn-lg" id="startBtn">Start practicing →</button>
        <a class="btn btn-ghost btn-lg" href="#/history">View history</a>
      </div>
      <div class="hero-stats">
        <div class="hero-stat"><strong>${SECTIONS.length}</strong> question types</div>
        <div class="hero-stat"><strong>${Object.keys(COURSES).length}</strong> AP courses</div>
        <div class="hero-stat"><strong>⏱</strong> real exam timing</div>
        <div class="hero-stat"><strong>✦</strong> guided & normal modes</div>
      </div>
    </section>
    ${aiMode() === 'mock' ? '<div class="demo-banner">Demo mode (MOCK_AI=on): prompts and grades are placeholders.</div>' : ''}
    ${aiMode() === 'off' ? '<div class="demo-banner">Grading is temporarily unavailable. Please check back soon.</div>' : ''}
    ${!state.auth ? `<div class="guest-note glass" style="max-width:900px;margin:0 auto 22px"><span style="font-size:22px">✦</span><div class="grow">Create a free account to generate prompts and get <b>${state.config?.plans?.freeGradings ?? 3} free AI gradings</b>. No card needed.</div><button class="btn btn-primary btn-sm" id="homeSignup">Sign up free</button></div>` : ''}
    ${resume}
    <section id="types">
      <div class="section-head">
        <div><div class="eyebrow">Step 1</div><h2>Choose a question type</h2></div>
        <div class="tabs" id="catTabs"><span class="tab-ink"></span>
          <button data-cat="all" class="${state.homeCat === 'all' ? 'active' : ''}">All</button>
          ${CATEGORIES.map((c) => `<button data-cat="${c.id}" class="${state.homeCat === c.id ? 'active' : ''}">${esc(c.name)}</button>`).join('')}
        </div>
      </div>
      <div class="card-grid" id="cardGrid"></div>
    </section>`;

  // rotating word
  const words = ['LEQ', 'DBQ', 'SAQ', 'AAQ', 'EBQ', 'Synthesis', 'FRQ', 'Argument'];
  let wi = 0;
  const rot = $('#rot');
  const iv = setInterval(() => { wi = (wi + 1) % words.length; rot.innerHTML = `<span>${words[wi]}</span>`; }, 2200);
  onLeave(() => clearInterval(iv));

  $('#startBtn').onclick = () => $('#types').scrollIntoView({ behavior: reduceMotionQ.matches ? 'auto' : 'smooth' });
  $('#homeSignup')?.addEventListener('click', () => openAuth('register'));
  $('#discardDraft')?.addEventListener('click', async () => {
    if (await confirmModal({ title: 'Discard draft?', body: 'Your unfinished response will be deleted.', ok: 'Discard', danger: true })) {
      state.session = null; saveSession(); viewHome();
    }
  });

  const tabs = $('#catTabs');
  const renderCards = () => {
    const grid = $('#cardGrid');
    const cats = state.homeCat === 'all' ? CATEGORIES : CATEGORIES.filter((c) => c.id === state.homeCat);
    let i = 0;
    grid.innerHTML = cats.map((cat) => {
      const secs = SECTIONS.filter((s) => s.category === cat.id);
      return `${state.homeCat === 'all' ? `<div class="cat-label">${esc(cat.name)}</div>` : ''}
      ${secs.map((s) => `
        <a class="tcard" href="#/practice/${s.id}" style="--hue:${cat.hue};--i:${Math.min(i++, 8)}">
          <div class="tcard-top"><div class="tcard-icon">${s.icon}</div><span class="badge hue">${esc(s.abbr)}</span></div>
          <h3>${esc(s.name)}</h3>
          <p>${esc(s.desc)}</p>
          <div class="tcard-meta">
            <span class="chip time">${s.variants ? 'varies' : `${s.minutes} min`}</span>
            <span class="chip">${s.variants ? 'pts vary' : `${s.points} pts`}</span>
            ${s.courses.map((c) => `<span class="chip">${esc(COURSES[c].short)}</span>`).join('')}
          </div>
          <span class="arrow">→</span>
        </a>`).join('')}`;
    }).join('');
    $$('.tcard', grid).forEach((c) => tilt(c));
  };
  $$('button', tabs).forEach((b) => (b.onclick = () => {
    state.homeCat = b.dataset.cat;
    $$('button', tabs).forEach((x) => x.classList.toggle('active', x === b));
    placeInk(tabs);
    renderCards();
  }));
  renderCards();
  requestAnimationFrame(() => placeInk(tabs));
  const onResize = () => placeInk(tabs);
  window.addEventListener('resize', onResize);
  onLeave(() => window.removeEventListener('resize', onResize));
}

// =========================================================================
// SETUP (choose course / unit / options)
// =========================================================================
const TOPIC_IDEAS = {
  apush: ['Market Revolution', 'Reconstruction', 'Progressive Era reforms', 'Cold War foreign policy'],
  apwh: ['Mongol Empire trade', 'Industrialization in Japan', 'Decolonization in Africa', 'Atlantic Revolutions'],
  apeh: ['Protestant Reformation', 'French Revolution', 'Unification of Germany', 'Collapse of the USSR'],
  apgov: ['Federalism', 'Judicial review', 'Voting rights', 'Interest groups'],
  compgov: ['Rule of law in Russia', 'Mexico\'s elections', 'Nigeria federalism'],
  appsych: ['Sleep and memory', 'Conformity', 'Operant conditioning', 'Depression treatment'],
  aphug: ['Gentrification', 'Migration push/pull factors', 'Green Revolution', 'Devolution'],
  apmacro: ['Monetary policy', 'Exchange rates', 'Inflation'],
  apmicro: ['Monopoly pricing', 'Externalities', 'Labor markets'],
  aplang: ['Social media', 'College admissions', 'Climate action', 'Artificial intelligence'],
  aplit: ['Grief', 'Ambition', 'Nature imagery', 'Family conflict'],
  apbio: ['Enzyme activity', 'Photosynthesis', 'Gene regulation', 'Population genetics'],
  apchem: ['Buffers', 'Reaction rates', 'Galvanic cells'],
  apes: ['Ocean acidification', 'Renewable energy', 'Invasive species'],
  apphys1: ['Projectile motion', 'Collisions', 'Rotational inertia'],
  apcalcab: ['Related rates', 'Particle motion', 'Accumulation from a table'],
  apstats: ['Confidence intervals', 'Experimental design', 'Regression'],
  apcsa: ['String manipulation', 'Grid games', 'ArrayList filtering'],
};

function viewSetup(sectionId) {
  const section = getSection(sectionId);
  if (!section) { location.hash = '#/'; return; }
  const hue = hueOf(section);
  const prefs = storage.get(KEYS.prefs, {});
  const sp = prefs[sectionId] || {};
  const setup = {
    courseId: section.courses.includes(sp.courseId) ? sp.courseId : section.courses[0],
    unitId: sp.unitId || 'any',
    variantId: sp.variantId || null,
    topic: '',
    source: prefs.source || 'any',
    mode: prefs.mode || 'guided',
    timed: prefs.timed !== false,
  };

  view.innerHTML = `
    <a class="back-link" href="#/">← All question types</a>
    <div class="setup-hero" style="--hue:${hue}">
      <div class="big-icon">${section.icon}</div>
      <div>
        <div class="eyebrow">${esc(CATEGORIES.find((c) => c.id === section.category).name)} · ${esc(section.abbr)}</div>
        <h1>${esc(section.name)}</h1>
        <p class="muted" style="margin:8px 0 0">${esc(section.desc)}${section.note ? ` <span style="opacity:.8">${esc(section.note)}</span>` : ''}</p>
      </div>
    </div>
    <div class="setup-layout">
      <div class="steps" id="steps"></div>
      <aside class="summary-card glass" id="summary"></aside>
    </div>`;

  const steps = $('#steps');
  const render = () => {
    const course = COURSES[setup.courseId];
    const variants = getVariants(section, setup.courseId);
    if (variants.length && !variants.some((v) => v.id === setup.variantId)) setup.variantId = variants[0].id;
    if (!variants.length) setup.variantId = null;
    if (setup.unitId !== 'any' && !course.units.some((u) => u.id === setup.unitId)) setup.unitId = 'any';
    const spec = resolveSpec(sectionId, setup.courseId, setup.variantId);
    let n = 1;
    steps.innerHTML = `
      <div class="step glass">
        <div class="step-head"><span class="step-num">${n++}</span><h3>Class</h3></div>
        <div class="choice-grid">
          ${section.courses.map((c) => `<button class="choice ${c === setup.courseId ? 'selected' : ''}" data-course="${c}">
            <b>${esc(COURSES[c].short)}</b><span>${esc(COURSES[c].name)}</span></button>`).join('')}
        </div>
      </div>
      ${variants.length ? `
      <div class="step glass">
        <div class="step-head"><span class="step-num">${n++}</span><h3>Question format</h3></div>
        <div class="choice-grid">
          ${variants.map((v) => {
            const vs = resolveSpec(sectionId, setup.courseId, v.id);
            return `<button class="choice ${v.id === setup.variantId ? 'selected' : ''}" data-variant="${v.id}">
              <b>${esc(v.name)}</b><span>${vs.minutes} min · ${vs.points} pts</span></button>`;
          }).join('')}
        </div>
      </div>` : ''}
      <div class="step glass">
        <div class="step-head"><span class="step-num">${n++}</span><h3>${esc(course.unitLabel)}</h3><span class="muted">optional</span></div>
        <div class="unit-chips">
          <button class="unit-chip ${setup.unitId === 'any' ? 'selected' : ''}" data-unit="any">✦ Any ${esc(course.unitLabel.toLowerCase())}</button>
          ${course.units.map((un) => `<button class="unit-chip ${un.id === setup.unitId ? 'selected' : ''}" data-unit="${un.id}">${esc(un.name)}</button>`).join('')}
        </div>
      </div>
      <div class="step glass">
        <div class="step-head"><span class="step-num">${n++}</span><h3>Specific topic</h3><span class="muted">optional</span></div>
        <input class="input" id="topic" maxlength="200" placeholder="e.g. ${esc((TOPIC_IDEAS[setup.courseId] || ['anything you\'re studying'])[0])}" value="${esc(setup.topic)}">
        <div class="suggestions">${(TOPIC_IDEAS[setup.courseId] || []).map((t) => `<button data-topic="${esc(t)}">${esc(t)}</button>`).join('')}</div>
      </div>
      <div class="step glass">
        <div class="step-head"><span class="step-num">${n++}</span><h3>Prompt source</h3></div>
        <div class="seg" id="srcSeg"><span class="seg-ink"></span>
          <button data-src="past" class="${setup.source === 'past' ? 'active' : ''}">📚 Past AP exam</button>
          <button data-src="ai" class="${setup.source === 'ai' ? 'active' : ''}">✨ AI original</button>
          <button data-src="any" class="${setup.source === 'any' ? 'active' : ''}">🎲 Surprise me</button>
        </div>
        <p class="muted" style="font-size:12.5px;margin:10px 0 0">Past-exam prompts are recalled from released College Board questions; if a matching one isn't available the AI writes an original and labels it clearly.</p>
      </div>
      <div class="step glass">
        <div class="step-head"><span class="step-num">${n++}</span><h3>Mode</h3></div>
        <div class="mode-cards">
          <button class="choice mode-card ${setup.mode === 'guided' ? 'selected' : ''}" data-mode="guided">
            <span class="mode-emoji">🧭</span><b>Guided</b><span>Template, sentence starters, rubric checklist and hints beside your editor.</span></button>
          <button class="choice mode-card ${setup.mode === 'normal' ? 'selected' : ''}" data-mode="normal">
            <span class="mode-emoji">🎯</span><b>Normal</b><span>Just you, the prompt and the clock — like exam day.</span></button>
        </div>
        <label class="toggle" style="margin-top:16px">
          <input type="checkbox" id="timed" ${setup.timed ? 'checked' : ''}><span class="track"></span>
          <span><b>Timed</b> <span class="muted">— ${spec.minutes} minutes, same as the AP exam</span></span>
        </label>
      </div>`;

    $('#summary').innerHTML = `
      <h3>Your session</h3>
      <div class="summary-row"><span>Type</span><span>${esc(spec.label)}</span></div>
      ${spec.variantName ? `<div class="summary-row"><span>Format</span><span>${esc(spec.variantName)}</span></div>` : ''}
      <div class="summary-row"><span>Class</span><span>${esc(course.short)}</span></div>
      <div class="summary-row"><span>${esc(course.unitLabel)}</span><span>${setup.unitId === 'any' ? 'Any' : esc(course.units.find((x) => x.id === setup.unitId).name)}</span></div>
      <div class="summary-row"><span>Time</span><span>${setup.timed ? `${spec.minutes}:00` : 'Untimed'}</span></div>
      <div class="summary-row"><span>Points</span><span>${spec.points}</span></div>
      <div class="summary-row"><span>Mode</span><span>${setup.mode === 'guided' ? 'Guided 🧭' : 'Normal 🎯'}</span></div>
      <button class="btn btn-primary btn-lg" id="genBtn">${state.auth ? 'Generate my prompt ✦' : 'Sign up free to start ✦'}</button>
      <div class="note">${!state.auth ? `${state.config?.plans?.freeGradings ?? 3} free gradings · no card needed`
        : state.me ? (state.me.usage.plan === 'pass' ? `Season Pass · ${passLeftText(state.me.usage)}` : `${state.me.usage.gradingsLeft} free grading${state.me.usage.gradingsLeft === 1 ? '' : 's'} left`) : 'Your attempt will be saved to your account.'}</div>`;

    // wire
    $$('[data-course]', steps).forEach((b) => (b.onclick = () => { setup.courseId = b.dataset.course; render(); }));
    $$('[data-variant]', steps).forEach((b) => (b.onclick = () => { setup.variantId = b.dataset.variant; render(); }));
    $$('[data-unit]', steps).forEach((b) => (b.onclick = () => { setup.unitId = b.dataset.unit; render(); }));
    $$('[data-mode]', steps).forEach((b) => (b.onclick = () => { setup.mode = b.dataset.mode; render(); }));
    $('#timed').onchange = (e) => { setup.timed = e.target.checked; render(); };
    $('#topic').oninput = (e) => { setup.topic = e.target.value; };
    $$('[data-topic]', steps).forEach((b) => (b.onclick = () => { setup.topic = b.dataset.topic; $('#topic').value = setup.topic; $('#topic').focus(); }));
    const seg = $('#srcSeg');
    $$('button', seg).forEach((b) => (b.onclick = () => {
      setup.source = b.dataset.src;
      $$('button', seg).forEach((x) => x.classList.toggle('active', x === b));
      placeInk(seg);
    }));
    requestAnimationFrame(() => placeInk(seg));
    $('#genBtn').onclick = () => {
      if (!state.auth) return openAuth('register', { reason: 'Create a free account to generate prompts. You also get free AI gradings.', then: () => generate(section, setup) });
      generate(section, setup);
    };
  };
  render();
  const onResize = () => { const seg = $('#srcSeg'); if (seg) placeInk(seg); };
  window.addEventListener('resize', onResize);
  onLeave(() => window.removeEventListener('resize', onResize));
}

const GEN_MSGS = ['Flipping through released exams…', 'Consulting the course framework…', 'Drafting your prompt…', 'Assembling sources…', 'Writing the scoring guidelines…', 'Almost ready…'];

async function generate(section, setup) {
  if (state.session?.prompt && wordCount(state.session.response || '') > 15) {
    const ok = await confirmModal({ title: 'Replace your draft?', body: 'You have an unfinished response. Starting a new prompt will discard it.', ok: 'Start new', danger: true });
    if (!ok) return;
  }
  const prefs = storage.get(KEYS.prefs, {});
  prefs[section.id] = { courseId: setup.courseId, unitId: setup.unitId, variantId: setup.variantId };
  Object.assign(prefs, { source: setup.source, mode: setup.mode, timed: setup.timed });
  storage.set(KEYS.prefs, prefs);

  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  overlay.innerHTML = `<div class="loader-box"><div class="orbit"><div class="core"></div><div class="sat"></div><div class="sat s2"></div></div>
    <div class="loader-msg" id="lmsg"><span>${GEN_MSGS[0]}</span></div>
    <div class="loader-sub">${esc(COURSES[setup.courseId].short)} · ${esc(section.name)}${setup.topic ? ` · “${esc(setup.topic)}”` : ''}</div></div>`;
  document.body.appendChild(overlay);
  let mi = 0;
  const iv = setInterval(() => { mi = Math.min(mi + 1, GEN_MSGS.length - 1); $('#lmsg', overlay).innerHTML = `<span>${GEN_MSGS[mi]}</span>`; }, 2600);
  try {
    const genBody = { sectionId: section.id, courseId: setup.courseId, unitId: setup.unitId, variantId: setup.variantId, topic: setup.topic.trim().slice(0, 200), source: setup.source };
    const { prompt } = await api('/api/generate', { method: 'POST', body: genBody });
    const spec = resolveSpec(section.id, setup.courseId, setup.variantId);
    state.session = {
      sectionId: section.id, courseId: setup.courseId, unitId: setup.unitId, variantId: setup.variantId,
      topic: setup.topic, mode: setup.mode, timed: setup.timed, limitSec: spec.minutes * 60,
      prompt, response: '', elapsed: 0, running: true, timeUpShown: false, hintsShown: false,
    };
    saveSession();
    location.hash = '#/write';
  } catch (e) {
    if (e.code === 'free_limit') { overlay.remove(); openPaywall({ reason: 'free_limit', usage: e.usage }); }
    else toast(e.message, 'error', 6000);
  } finally {
    clearInterval(iv);
    overlay.remove();
  }
}

// =========================================================================
// WRITE
// =========================================================================
function renderStimulus(stim, openFirst) {
  return stim.map((s, i) => `
    <details class="stim" ${openFirst && i === 0 ? 'open' : ''}>
      <summary><b>${esc(s.label)}</b><span>${esc(s.title)}</span></summary>
      <div class="stim-body">
        ${s.attribution ? `<div class="attr">${esc(s.attribution)}</div>` : ''}
        ${s.content ? `<div class="txt ${s.kind === 'poem' ? 'poem' : s.kind === 'code' ? 'code' : ''}">${esc(s.content)}</div>` : ''}
        ${s.table ? `<table class="data">${s.table.caption ? `<caption>${esc(s.table.caption)}</caption>` : ''}
          <thead><tr>${s.table.headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
          <tbody>${s.table.rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>` : ''}
      </div>
    </details>`).join('');
}

function promptPanelHtml(prompt, sectionId) {
  const stim = prompt.stimulus || [];
  return `
    ${prompt.directions ? `<div class="directions">${esc(prompt.directions)}</div>` : ''}
    <h4>Prompt</h4>
    <div class="prompt-text">${esc(prompt.prompt)}</div>
    ${prompt.parts?.length ? `<div class="parts">${prompt.parts.map((p) => `<div class="part"><span class="pl">${esc(p.label)}</span><div>${esc(p.text)}</div></div>`).join('')}</div>` : ''}
    ${stim.length ? `<h4 style="margin-top:6px">${sectionId === 'dbq' ? 'Documents' : 'Sources & stimulus'}</h4>${renderStimulus(stim, stim.length <= 3)}` : ''}`;
}

const PLACEHOLDERS = {
  leq: 'Start with your contextualization, then your thesis…',
  dbq: 'Start with contextualization, then a thesis that groups the documents…',
  saq: 'a) …\n\nb) …\n\nc) …',
  aaq: 'A) …\n\nB) …\n\nC) …\n\nD) …\n\nE) …\n\nF) …',
  ebq: 'A) Claim: …\n\nB) (i) … (ii) …\n\nC) (i) … (ii) …',
  csa: '// Part (a)\n',
};

function viewWrite() {
  const s = state.session;
  if (!s?.prompt) { location.hash = '#/'; return; }
  const section = getSection(s.sectionId);
  const course = COURSES[s.courseId];
  const spec = resolveSpec(s.sectionId, s.courseId, s.variantId);
  const isPast = s.prompt.sourceType === 'past_exam';
  const R = 16, C = 2 * Math.PI * R;

  view.innerHTML = `
    <div class="write-bar glass">
      <div class="title">
        <h2>${esc(s.prompt.title)}</h2>
        <div><span class="src-badge ${isPast ? 'past' : 'ai'}">${isPast ? 'PAST EXAM' : 'AI ORIGINAL'}</span>
          <span>${esc(s.prompt.sourceLabel)}</span><span>·</span><span>${esc(course.short)} ${esc(spec.label)}</span></div>
      </div>
      <div class="timer" id="timer">
        <svg viewBox="0 0 40 40"><defs><linearGradient id="timerGrad"><stop offset="0" stop-color="#a78bfa"/><stop offset="1" stop-color="#22d3ee"/></linearGradient></defs>
          <circle class="ring-bg" cx="20" cy="20" r="${R}" fill="none" stroke-width="4"/>
          <circle class="ring" id="tring" cx="20" cy="20" r="${R}" fill="none" stroke-width="4" stroke-dasharray="${C}" stroke-dashoffset="0"/></svg>
        <span class="digits" id="tdigits">--:--</span>
        <button class="icon-btn" id="pauseBtn" style="width:30px;height:30px" title="Pause / resume">⏸</button>
      </div>
      <span class="wc"><b id="wc">0</b> words</span>
      <button class="btn btn-ghost btn-sm" id="modeBtn" title="Toggle guided mode">${s.mode === 'guided' ? '🧭 Guided' : '🎯 Normal'}</button>
      <button class="btn btn-primary" id="submitBtn">Submit for grading ✦</button>
      ${state.me ? `<span class="wc left-note">${state.me.usage.plan === 'pass' ? `${state.me.usage.gradingsLeft} left ${passWindow(state.me.usage)}` : `${state.me.usage.gradingsLeft} free left`}</span>` : ''}
    </div>
    <div class="write-grid ${s.mode === 'guided' ? 'guided' : ''}" id="wgrid">
      <aside class="panel glass">${promptPanelHtml(s.prompt, s.sectionId)}</aside>
      <div class="editor-wrap glass">
        <div class="editor-head"><span>Your response</span><span class="saved" id="saved">Draft saved</span></div>
        <textarea class="editor ${section.id === 'csa' ? 'code' : ''}" id="editor" aria-label="Your response" spellcheck="${section.id !== 'csa'}" placeholder="${esc(PLACEHOLDERS[section.id] || 'Start writing your response…')}"></textarea>
      </div>
      ${s.mode === 'guided' ? guidePanelHtml(section, s) : ''}
    </div>`;

  const editor = $('#editor');
  editor.value = s.response || '';
  const wc = $('#wc');
  wc.textContent = wordCount(editor.value);
  let saveT;
  let wcRaf = 0;
  editor.addEventListener('input', () => {
    s.response = editor.value;
    if (!wcRaf) wcRaf = requestAnimationFrame(() => { wcRaf = 0; wc.textContent = wordCount(editor.value); });
    $('#saved').style.opacity = .3;
    clearTimeout(saveT);
    saveT = setTimeout(() => { saveSession(); $('#saved').style.opacity = 1; }, 400);
  });
  editor.addEventListener('keydown', (e) => {
    if (e.key === 'Tab' && section.id === 'csa') {
      e.preventDefault();
      editor.setRangeText('    ', editor.selectionStart, editor.selectionEnd, 'end');
      editor.dispatchEvent(new Event('input'));
    }
  });
  if (matchMedia('(min-width: 821px)').matches) setTimeout(() => editor.focus({ preventScroll: true }), 300);

  if (s.mode === 'guided') wireGuide(section, s, editor);

  // ---- timer ----
  const timer = $('#timer'), digits = $('#tdigits'), tring = $('#tring'), pauseBtn = $('#pauseBtn');
  let last = Date.now();
  if (!s.running) s.running = true;
  const paint = () => {
    if (s.timed) {
      const rem = s.limitSec - s.elapsed;
      digits.textContent = rem >= 0 ? fmtTime(rem) : fmtTime(rem);
      tring.style.strokeDashoffset = String(C * Math.min(1, s.elapsed / s.limitSec));
      timer.classList.toggle('warn', rem <= 300 && rem > 60);
      timer.classList.toggle('danger', rem <= 60 && rem >= 0);
      timer.classList.toggle('over', rem < 0);
      if (rem <= 0 && !s.timeUpShown) { s.timeUpShown = true; saveSession(); timeUp(); }
    } else {
      digits.textContent = fmtTime(s.elapsed);
      tring.style.strokeDashoffset = String(C * (1 - ((s.elapsed % 60) / 60)));
    }
    pauseBtn.textContent = s.running ? '⏸' : '▶';
  };
  let shown = -1;
  const iv = setInterval(() => {
    const now = Date.now();
    if (s.running) { s.elapsed += (now - last) / 1000; if (Math.floor(s.elapsed) % 5 === 0) saveSession(); }
    last = now;
    const sec = Math.floor(s.elapsed);
    if (sec !== shown) { shown = sec; paint(); }
  }, 250);
  pauseBtn.onclick = () => { s.running = !s.running; saveSession(); paint(); toast(s.running ? 'Timer resumed' : 'Timer paused — no pausing on the real exam!'); };
  onLeave(() => { clearInterval(iv); s.running = false; saveSession(); });

  const timeUp = async () => {
    const m = openModal(`
      <div style="text-align:center"><div style="font-size:50px;margin-bottom:8px">⏰</div>
      <h2>Time's up!</h2><p class="sub">On exam day, pencils would be down. Submit now for an honest score, or keep writing — your overtime will be tracked.</p>
      <div style="display:flex;gap:10px"><button class="btn btn-ghost" data-close style="flex:1">Keep writing</button>
      <button class="btn btn-primary" id="tuSubmit" style="flex:1">Submit now</button></div></div>`);
    $('#tuSubmit', m.el).onclick = () => { m.close(); submit(); };
  };
  paint();

  $('#modeBtn').onclick = () => {
    s.mode = s.mode === 'guided' ? 'normal' : 'guided';
    saveSession();
    route();
  };
  let submitting = false;
  $('#submitBtn').onclick = async () => {
    if (submitting) return;
    if (wordCount(editor.value) < 5) { toast('Write a little more before submitting.', 'error'); return; }
    if (s.timed && s.elapsed < s.limitSec * 0.5 && wordCount(editor.value) < 80) {
      const ok = await confirmModal({ title: 'Submit already?', body: `You still have ${fmtTime(s.limitSec - s.elapsed)} left and ${wordCount(editor.value)} words. Submit anyway?`, ok: 'Submit' });
      if (!ok) return;
    }
    submit();
  };

  async function submit() {
    if (submitting) return; // double click / Enter + "Submit now": grade once
    if (editor.value.length > MAX_RESPONSE_CHARS) {
      toast(`Your response is over ${MAX_RESPONSE_CHARS.toLocaleString()} characters. Shorten it a little, then submit. Your draft is saved.`, 'error', 7000);
      return;
    }
    submitting = true;
    try {
      s.running = false;
      s.response = editor.value;
      saveSession();
      await gradeSession(s);
    } finally {
      submitting = false;
    }
  }
}

function guidePanelHtml(section, s) {
  const hints = s.prompt.guidedHints || [];
  return `<aside class="panel glass guide-panel" id="guide">
    ${hints.length ? `<h4>Prompt hints</h4>
      ${s.hintsShown ? `<ul class="hints">${hints.map((h) => `<li>${esc(h)}</li>`).join('')}</ul>`
        : `<button class="reveal-btn" id="revealHints">💡 Reveal ${hints.length} hints for this prompt</button>`}` : ''}
    <h4>Structure</h4>
    ${section.template.map((t, i) => `
      <div class="guide-step">
        <div class="gs-head"><span class="gs-n">${i + 1}</span>${esc(t.title)}</div>
        <p>${esc(t.tip)}</p>
        ${t.starter ? `<div class="starter">${esc(t.starter)}</div><button class="ins" data-ins="${i}">+ Insert starter</button>` : ''}
      </div>`).join('')}
    <h4 style="margin-top:18px">Rubric checklist</h4>
    <div class="rubric-mini">${esc(section.rubric)}</div>
  </aside>`;
}

function wireGuide(section, s, editor) {
  $('#revealHints')?.addEventListener('click', () => { s.hintsShown = true; saveSession(); route(); });
  $$('[data-ins]').forEach((b) => (b.onclick = () => {
    const t = section.template[Number(b.dataset.ins)].starter;
    const v = editor.value;
    let start = editor.selectionStart ?? v.length;
    if (document.activeElement !== editor && editor.selectionStart === 0 && v.length) start = v.length;
    const before = v.slice(0, start);
    const sep = !before.trim() ? '' : before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
    editor.setRangeText(sep + t, start, editor.selectionEnd ?? start, 'end');
    editor.focus();
    editor.dispatchEvent(new Event('input'));
  }));
}

// =========================================================================
// GRADING (streams progress from the server)
// =========================================================================
const STAGES = ['Reading', 'Applying rubric', 'Annotating', 'Writing upgrade', 'Finalizing'];

async function gradeSession(s) {
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  overlay.innerHTML = `<div class="grading-box glass">
    <div class="eyebrow">AP Reader at work</div>
    <h2 style="margin:8px 0 18px">Grading your response</h2>
    <div class="scan"><div class="scan-text">${esc((s.response || '').slice(0, 700))}</div></div>
    <div class="stages">${STAGES.map((x, i) => `<span class="stage ${i === 0 ? 'active' : ''}" data-st="${i}">${x}</span>`).join('')}</div>
    <div class="early-score" id="eScore"></div>
    <div class="early-summary" id="eSum">Reading every sentence against the official rubric…</div>
    <div class="progress"><div id="pbar"></div></div>
  </div>`;
  document.body.appendChild(overlay);

  const setStage = (k) => $$('.stage', overlay).forEach((el, i) => { el.classList.toggle('done', i < k); el.classList.toggle('active', i === k); });
  const expected = (s.response || '').length * 1.2 + 3500;
  let buf = '', stage = 0, scoreShown = false, fakeP = 0;
  const pbar = $('#pbar', overlay);
  const setP = (pct) => { pbar.style.transform = `scaleX(${pct / 100})`; }; // transform, not width: no layout per update
  const creep = setInterval(() => { if (!buf) { fakeP = Math.min(fakeP + 0.6, 12); setP(fakeP); } }, 400);

  const body = {
    sectionId: s.sectionId, courseId: s.courseId, unitId: s.unitId, variantId: s.variantId,
    mode: s.mode, topic: s.topic, timed: s.timed, prompt: s.prompt, response: s.response, timeUsedSec: Math.round(s.elapsed),
  };
  const onDelta = (d) => {
    if (d === '\u0000reset') { buf = ''; return; }
    buf += d;
    setP(Math.max(fakeP, Math.min(97, 12 + (buf.length / expected) * 85)));
    const k = buf.includes('"revisionNotes"') ? 4 : buf.includes('"revisedResponse"') ? 3 : buf.includes('"annotations"') ? 2 : 1;
    if (k !== stage) { stage = k; setStage(k); }
    if (!scoreShown) {
      const m = buf.match(/"score"\s*:\s*(\d+)\s*,\s*"maxScore"\s*:\s*(\d+)/);
      if (m) {
        scoreShown = true;
        const el = $('#eScore', overlay);
        el.innerHTML = `<span class="grad-text">${m[1]}</span><span class="muted" style="font-size:24px"> / ${m[2]}</span>`;
        el.animate([{ opacity: 0, transform: 'scale(.6)' }, { opacity: 1, transform: 'none' }], { duration: 600, easing: 'cubic-bezier(.22,1,.36,1)' });
      }
    }
    const sm = buf.match(/"summary"\s*:\s*"((?:[^"\\]|\\.)*)/);
    if (sm) { try { $('#eSum', overlay).textContent = JSON.parse(`"${sm[1].replace(/\\$/, '')}"`); } catch { /* partial escape */ } }
  };
  try {
    const result = await streamServerGrade(body, onDelta);
    if (!result) throw new Error('Grading was interrupted. Your draft is safe — try submitting again.');
    setP(100);
    setStage(5);
    const attempt = result.attempt;
    if (result.usage && state.me) { state.me.usage = result.usage; renderNav(); }
    state.cache.set(attempt.id, attempt);
    state.session = null;
    saveSession();
    await new Promise((r) => setTimeout(r, 450));
    overlay.remove();
    location.hash = `#/result/${attempt.id}`;
  } catch (e) {
    overlay.remove();
    if (['free_limit', 'daily_cap', 'weekly_cap', 'season_cap'].includes(e.code)) openPaywall({ reason: e.code, usage: e.usage, draft: true });
    else if (e.code === 'duplicate' && e.attemptId) {
      // Same answer to the same question was already graded: show that result instead of paying again.
      state.session = null;
      saveSession();
      toast(e.message, 'info', 7000);
      location.hash = `#/result/${e.attemptId}`;
    }
    else if (e.code === 'auth') openAuth('register', { reason: 'Log in or sign up to get your essay graded. Your draft is saved.' });
    else toast(e.message, 'error', 7000);
  } finally {
    clearInterval(creep);
  }
}

async function streamServerGrade(body, onDelta) {
  const res = await api('/api/grade', { method: 'POST', raw: true, body });
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    if (res.status === 401) { if (state.auth) logout(true); throw Object.assign(new Error('Please log in.'), { code: 'auth' }); }
    throw Object.assign(new Error(j.error || `Grading failed (${res.status})`), { code: j.code, usage: j.usage, attemptId: j.attemptId });
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let pending = '', result = null;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    pending += dec.decode(value, { stream: true });
    let nl;
    while ((nl = pending.indexOf('\n')) >= 0) {
      const line = pending.slice(0, nl); pending = pending.slice(nl + 1);
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      if (msg.t === 'delta') onDelta(msg.d);
      else if (msg.t === 'done') result = msg;
      else if (msg.t === 'error') throw new Error(msg.error);
    }
  }
  return result;
}

// =========================================================================
// RESULT
// =========================================================================
async function loadAttempt(id) {
  if (state.cache.has(id)) return state.cache.get(id);
  const g = storage.get(KEYS.guest, []).find((a) => a.id === id);
  if (g) return g;
  if (state.auth) {
    const { attempt } = await api(`/api/attempts/${id}`);
    state.cache.set(id, attempt);
    return attempt;
  }
  return null;
}

const LEGEND = [['thesis', 'Thesis'], ['evidence', 'Evidence'], ['analysis', 'Analysis'], ['context', 'Context'], ['strength', 'Strength'], ['weakness', 'Needs work'], ['error', 'Error']];
const LEVEL_COLORS = { Exemplary: '#34d399', Strong: '#22d3ee', Proficient: '#a78bfa', Developing: '#fbbf24', Beginning: '#f87171' };

async function viewResult(id) {
  view.innerHTML = '<div class="empty"><div class="orbit" style="width:70px;height:70px"><div class="core" style="inset:20px"></div><div class="sat"></div></div></div>';
  let a;
  try { a = await loadAttempt(id); } catch (e) { a = null; }
  if (!a) {
    view.innerHTML = `<div class="empty glass" style="margin-top:40px"><div class="big">🔍</div><h2>Attempt not found</h2>
      <p class="muted">${state.auth ? 'It may have been deleted.' : 'Log in to see attempts saved to your account.'}</p><a class="btn btn-primary" href="#/history">Go to history</a></div>`;
    return;
  }
  const g = a.grade, section = getSection(a.sectionId), course = COURSES[a.courseId];
  const spec = resolveSpec(a.sectionId, a.courseId, a.variantId);
  const pct = g.maxScore ? g.score / g.maxScore : 0;
  const R = 74, C = 2 * Math.PI * R;
  const lvlColor = LEVEL_COLORS[g.performanceLevel] || scoreColor(pct);
  const over = a.timed && a.timeUsedSec > a.timeLimitSec;

  view.innerHTML = `
    <a class="back-link" href="#/history">← History</a>
    <section class="result-hero glass">
      <div class="score-ring">
        <svg viewBox="0 0 170 170"><defs><linearGradient id="sg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#a78bfa"/><stop offset=".5" stop-color="#22d3ee"/><stop offset="1" stop-color="${scoreColor(pct)}"/></linearGradient></defs>
          <circle class="bg" cx="85" cy="85" r="${R}" fill="none" stroke-width="12"/>
          <circle class="fg" id="fg" cx="85" cy="85" r="${R}" fill="none" stroke="url(#sg)" stroke-width="12" stroke-dasharray="${C}" stroke-dashoffset="${C}"/></svg>
        <div class="val"><div><b id="scoreNum">0</b><span>out of ${g.maxScore}</span></div></div>
      </div>
      <div>
        <span class="level" style="background:${lvlColor}22;color:${lvlColor};border:1px solid ${lvlColor}55">${esc(g.performanceLevel)} · ${Math.round(pct * 100)}%</span>
        <h1>${esc(a.prompt.title)}</h1>
        <p class="summary">${esc(g.summary)}</p>
        <div class="result-meta">
          <span class="chip">${esc(course.short)}</span><span class="chip">${esc(spec.label)}</span>
          ${spec.variantName ? `<span class="chip">${esc(spec.variantName)}</span>` : ''}
          <span class="chip">${a.mode === 'guided' ? '🧭 Guided' : '🎯 Normal'}</span>
          <span class="chip time" style="${over ? 'color:var(--red)' : ''}">${fmtTime(a.timeUsedSec)}${a.timed ? ` / ${fmtTime(a.timeLimitSec)}${over ? ' (overtime)' : ''}` : ''}</span>
          <span class="chip">${wordCount(a.response)} words</span>
          <span class="chip">${timeAgo(a.createdAt)}</span>
        </div>
      </div>
      <div class="result-actions">
        <button class="btn btn-primary" id="retrySame">↻ Rewrite this prompt</button>
        <a class="btn btn-ghost" href="#/practice/${a.sectionId}">New ${esc(section.abbr)} prompt</a>
      </div>
    </section>

    <div class="res-grid">
      <div class="card glass"><h3>📋 Rubric breakdown</h3>
        ${g.rubric.map((r, i) => `<div class="rub-row" style="animation-delay:${0.1 + i * 0.08}s">
          <div class="rub-top"><b>${esc(r.criterion)}</b>
            <div class="pips">${Array.from({ length: r.possible }, (_, k) => `<span class="pip ${k < r.earned ? 'on' : ''}" style="animation-delay:${0.4 + i * 0.1 + k * 0.08}s"></span>`).join('')}</div>
            <span class="rub-score" style="color:${r.earned === r.possible ? 'var(--green)' : r.earned ? 'var(--text)' : 'var(--muted)'}">${r.earned}/${r.possible}</span></div>
          <p>${esc(r.explanation)}</p></div>`).join('')}
      </div>
      <div style="display:flex;flex-direction:column;gap:18px">
        <div class="card glass"><h3>💪 What you did well</h3><ul class="list good">${g.strengths.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>
        <div class="card glass"><h3>🚀 How to score higher</h3><ul class="list bad">${g.improvements.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>
      </div>
    </div>

    <section class="essay-card glass">
      <div class="essay-tabs" id="etabs">
        <button class="tab active" data-tab="ann">🖍 Annotated original</button>
        <button class="tab" data-tab="diff">⇄ Original vs. upgraded</button>
        <button class="tab" data-tab="up">✨ Upgraded essay</button>
        <span class="spacer"></span>
        <span id="tabExtra"></span>
      </div>
      <div id="ebody"></div>
    </section>

    <details class="collapse glass"><summary>📝 The prompt</summary><div class="inner">${promptPanelHtml(a.prompt, a.sectionId)}</div></details>
    <details class="collapse glass"><summary>🎓 Scoring guidelines used</summary><div class="inner"><div class="pre">${esc(a.prompt.scoringGuidelines || '')}\n\n${esc(section.rubric)}</div></div></details>`;

  requestAnimationFrame(() => setTimeout(() => {
    $('#fg').style.strokeDashoffset = String(C * (1 - pct));
    countUp($('#scoreNum'), g.score);
  }, 150));
  if (pct >= 0.8 && Date.now() - new Date(a.createdAt).getTime() < 60_000) setTimeout(confetti, 700);

  $('#retrySame').onclick = async () => {
    if (state.session?.prompt && wordCount(state.session.response || '') > 15) {
      if (!(await confirmModal({ title: 'Replace your draft?', body: 'You have another unfinished response. Starting this one will discard it.', ok: 'Start', danger: true }))) return;
    }
    state.session = {
      sectionId: a.sectionId, courseId: a.courseId, unitId: a.unitId, variantId: a.variantId, topic: a.topic,
      mode: a.mode, timed: a.timed, limitSec: a.timeLimitSec, prompt: a.prompt, response: '', elapsed: 0, running: true, timeUpShown: false, hintsShown: false,
    };
    saveSession();
    location.hash = '#/write';
  };

  const ebody = $('#ebody'), extra = $('#tabExtra');
  const notesHtml = () => `<h4 style="margin:0 0 10px;font-size:12px;text-transform:uppercase;letter-spacing:.14em;color:var(--green)">What changed & why</h4>
    ${(g.revisionNotes || []).map((n) => `<div class="note-item"><b>${esc(n.change)}</b><span>${esc(n.why)}</span></div>`).join('') || '<p class="muted">No notes.</p>'}`;

  const tabs = {
    ann() {
      const { html, found } = renderAnnotated(a.response, g.annotations || []);
      extra.innerHTML = '';
      ebody.innerHTML = `
        <div class="legend">${LEGEND.map(([k, l]) => `<span><i class="type-${k}"></i>${l}</span>`).join('')}</div>
        <div class="essay-body"><div class="essay-text" id="etext">${html}</div>
        <div class="essay-side">${(g.annotations || []).map((n, i) => `
          <div class="ann-item" data-ai="${i}">
            <div class="ai-head"><span class="n type-${esc(n.type)}">${i + 1}</span><span class="t">${esc(n.type)}</span>${found.has(i) ? '' : '<span class="muted" style="font-size:11px;margin-left:auto">not located</span>'}</div>
            <q>${esc(n.quote)}</q><p>${esc(n.comment)}</p></div>`).join('')}</div></div>`;
      $$('mark.ann', ebody).forEach((m) => {
        const item = $(`.ann-item[data-ai="${m.dataset.ann}"]`, ebody);
        m.onmouseenter = () => item?.classList.add('hl');
        m.onmouseleave = () => item?.classList.remove('hl');
        m.onclick = () => item?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
      $$('.ann-item', ebody).forEach((it) => (it.onclick = () => {
        const m = $(`mark.ann[data-ann="${it.dataset.ai}"]`, ebody);
        if (!m) return;
        m.scrollIntoView({ behavior: 'smooth', block: 'center' });
        m.classList.remove('flash'); void m.offsetWidth; m.classList.add('flash');
      }));
    },
    diff() {
      if (!g.revisedResponse) return pending();
      const d = renderDiff(a.response, g.revisedResponse || '');
      extra.innerHTML = `<span class="diff-stats"><span><b class="g">+${d.added}</b> words added</span><span><b class="r">−${d.removed}</b> removed</span></span>`;
      ebody.innerHTML = `<div class="legend"><span><i style="background:rgba(52,211,153,.5)"></i>Added / upgraded</span><span><i style="background:rgba(248,113,113,.5)"></i>Removed from your original</span></div>
        <div class="essay-body"><div class="essay-text">${d.html}</div><div class="essay-side">${notesHtml()}</div></div>`;
    },
    up() {
      if (!g.revisedResponse) return pending();
      extra.innerHTML = '<button class="btn btn-ghost btn-sm" id="copyUp">Copy</button>';
      ebody.innerHTML = `<div class="essay-body"><div class="essay-text">${esc(g.revisedResponse || '')}</div><div class="essay-side">${notesHtml()}</div></div>`;
      $('#copyUp').onclick = async () => { try { await navigator.clipboard.writeText(g.revisedResponse || ''); toast('Upgraded essay copied'); } catch { toast('Copy failed', 'error'); } };
    },
  };
  function pending() {
    extra.innerHTML = '';
    ebody.innerHTML = '<div class="empty"><div class="big">✨</div><p class="muted">No upgraded version was saved for this attempt.</p></div>';
  }
  $$('#etabs .tab').forEach((b) => (b.onclick = () => {
    $$('#etabs .tab').forEach((x) => x.classList.toggle('active', x === b));
    tabs[b.dataset.tab]();
  }));
  tabs.ann();
}

// =========================================================================
// PAYWALL + CHECKOUT (display only — the server decides what's allowed)
// =========================================================================
const money = (cents) => `$${(cents / 100).toFixed(2)}`;
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' }) : '');
// Pass expiry is stored as the last second of the day in US Pacific time; show that calendar day everywhere.
const fmtPassDate = (iso) => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/Los_Angeles' }) : '');

function openPaywall({ reason = 'free_limit', usage = null, draft = false } = {}) {
  const b = state.me?.billing || state.config?.billing || {};
  const plans = state.config?.plans || {};
  const u = usage || state.me?.usage;
  if (reason === 'daily_cap' || reason === 'weekly_cap' || reason === 'season_cap') {
    // Pass fair-use limits. The server decides which one applies and when it lifts (usage.availableAt).
    const when = u?.availableAt || (reason === 'daily_cap' ? u?.resetsAt : null);
    const whenText = when ? new Date(when).toLocaleString(undefined, { weekday: 'long', hour: 'numeric', minute: '2-digit' }) : '';
    const saved = draft ? ' Your draft is saved.' : '';
    const support = state.config?.auth?.supportEmail;
    const invite = `<p class="alt" style="font-size:12.5px">Invite a friend for +${plans.referralBonus ?? 3} bonus gradings, which work on top of the daily and weekly limits. <a href="#/account">Get your link</a></p>`;
    const copy = {
      daily_cap: ['🌙', `That's today's ${plans.passDailyCap ?? 10} gradings`,
        `You can grade again ${whenText ? `at ${esc(whenText)}` : 'tomorrow'}.${saved} Rewrite or reread today's feedback in the meantime.`, invite],
      weekly_cap: ['🗓️', `That's ${plans.passWeeklyCap ?? 40} gradings this week`,
        `The weekly limit is rolling: each grading frees up 7 days after you made it. Your next one opens ${whenText ? `${esc(whenText)}` : 'within 7 days'}.${saved}`, invite],
      season_cap: ['🏁', `You've used your Pass's ${plans.passSeasonCap ?? 250} gradings`,
        `That's the fair-use limit that keeps the Season Pass affordable for everyone.${saved} If you need more before your exam, ${support ? `email <a href="mailto:${esc(support)}">${esc(support)}</a>` : 'contact support'} and we'll help.`, ''],
    }[reason];
    openModal(`
      <button class="icon-btn close" data-close aria-label="Close">✕</button>
      <div style="text-align:center"><div style="font-size:46px;margin-bottom:6px">${copy[0]}</div>
      <h2>${copy[1]}</h2>
      <p class="sub">${copy[2]}</p>
      <button class="btn btn-primary" data-close>Got it</button>
      ${copy[3]}</div>`);
    return;
  }
  const title = reason === 'free_limit' ? `You've used your ${plans.freeGradings ?? 3} free gradings` : `Upgrade to the ${esc(b.passName || 'Exam Season Pass')}`;
  const m = openModal(`
    <button class="icon-btn close" data-close aria-label="Close">✕</button>
    <div class="eyebrow">${reason === 'free_limit' ? 'Keep practicing' : 'Exam season'}</div>
    <h2 style="margin-top:8px">${title}</h2>
    <p class="sub">${draft ? 'Your draft is saved. ' : ''}Get the ${esc(b.passName || 'Exam Season Pass')} and keep getting point-by-point feedback all the way to exam day.</p>
    <div class="pw-card">
      <div class="pw-price">${money(b.priceCents ?? 2499)} <span>one-time · no subscription</span></div>
      <ul class="list good" style="margin-top:8px">
        <li>Up to ${plans.passDailyCap ?? 10} gradings a day, ${plans.passWeeklyCap ?? 40} a week</li>
        <li>Access through ${esc(fmtPassDate(b.passExpiresAt) || 'May 31, 2027')}</li>
        <li>Every course and question type</li>
      </ul>
    </div>
    ${b.available ? '<button class="btn btn-primary btn-lg" id="pwBuy" style="width:100%;margin-top:16px">Get the Season Pass</button>'
      : `<p class="muted" style="margin-top:16px">${b.seasonOver ? 'The Season Pass for this exam season has ended.' : 'Checkout isn\'t open yet. Check back soon!'}</p>`}
    <p class="alt" style="font-size:12.5px">Or invite friends: you both get +${plans.referralBonus ?? 3} gradings when they finish their first one. <a href="#/account" data-close>Get your link</a></p>
    <p class="alt" style="font-size:11.5px">Full refund within ${plans.refundDays ?? 14} days if you've used ${plans.refundMaxGradings ?? 10} or fewer gradings (<a href="/refund" target="_blank">refund policy</a>). Under 18? A parent or guardian must make or approve this purchase. Payments by Polar (taxes calculated at checkout). Scores are practice estimates, not official AP scores.</p>`);
  $('#pwBuy', m.el)?.addEventListener('click', (e) => startCheckout(e.currentTarget));
}

async function startCheckout(btn) {
  if (!state.auth) { openAuth('register', { reason: 'Create your account first, then you\'ll go straight to checkout.', then: () => startCheckout() }); return; }
  if (btn) { btn.disabled = true; btn.textContent = 'Opening secure checkout…'; }
  try {
    const { url, manual } = await api('/api/checkout', { method: 'POST', body: {} });
    if (manual) {
      window.open(url, '_blank', 'noopener');
      closeModal();
      openModal(`<button class="icon-btn close" data-close aria-label="Close">✕</button>
        <h2>Finish checkout in the new tab</h2>
        <p class="sub">Use the same email as your FRQ Studio account (<b>${esc(state.auth.user.email)}</b>). Your pass is activated by hand for now, usually within a few hours. You'll see it on your Account page.</p>
        <button class="btn btn-primary" data-close>OK</button>`);
      return;
    }
    location.href = url;
  } catch (e) {
    toast(e.message, 'error', 6000);
    if (btn) { btn.disabled = false; btn.textContent = 'Get the Season Pass'; }
  }
}

// =========================================================================
// ACCOUNT
// =========================================================================
async function viewAccount(params) {
  if (!state.auth) {
    view.innerHTML = `<div class="empty glass" style="margin-top:40px"><div class="big">👤</div><h2>Log in to see your account</h2>
      <p class="muted">Your plan, usage and invite link live here.</p><button class="btn btn-primary" id="accLogin">Log in or sign up</button></div>`;
    $('#accLogin').onclick = () => openAuth('register', { then: () => route() });
    if (params.get('buy')) openAuth('register', { reason: 'Create your account first, then you\'ll go straight to checkout.', then: () => startCheckout() });
    return;
  }
  view.innerHTML = '<div class="empty"><div class="orbit" style="width:70px;height:70px"><div class="core" style="inset:20px"></div><div class="sat"></div></div></div>';
  const me = await refreshMe();
  if (!me) { view.innerHTML = '<div class="empty glass"><p>Couldn\'t load your account. Check your connection and try again.</p></div>'; return; }
  const { usage: u, referral: r, payments, billing: b } = me;
  const pass = u.plan === 'pass';
  // For a Pass, the meter shows whichever limit is closest (day, rolling week or season).
  const pct = pass ? Math.max(u.dailyCap ? u.usedToday / u.dailyCap : 0, u.weeklyCap ? u.usedThisWeek / u.weeklyCap : 0, u.seasonCap ? u.seasonUsed / u.seasonCap : 0)
    : (u.freeLimit ? u.freeUsed / u.freeLimit : 0);

  view.innerHTML = `
    <div class="section-head" style="margin-top:40px"><div><div class="eyebrow">Account</div><h2>${esc(me.user.name)}</h2><p class="muted" style="margin:6px 0 0">${esc(me.user.email)}</p></div></div>
    <div id="checkoutStatus"></div>
    <div class="acct-grid">
      <section class="card glass">
        <h3>${pass ? '🎟️' : '🌱'} ${esc(u.planName)}</h3>
        ${pass ? `<p class="muted">Active through <b>${esc(fmtPassDate(u.passExpiresAt))}</b>. Thanks for supporting FRQ Studio!</p>`
          : `<p class="muted">${u.freeLeft} of ${u.freeLimit} free gradings left${u.bonusCredits ? `, plus ${u.bonusCredits} bonus` : ''}.</p>`}
        <div class="meter"><div style="transform:scaleX(${Math.min(1, pct)})"></div></div>
        <p class="muted" style="font-size:13px;margin-top:8px">${pass ? `${u.usedToday} of ${u.dailyCap} gradings used today · resets ${new Date(u.resetsAt).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : `${u.freeUsed} used`}${u.bonusCredits ? ` · ${u.bonusCredits} bonus credit${u.bonusCredits === 1 ? '' : 's'}` : ''}</p>
        ${pass ? `<p class="muted" style="font-size:12.5px;margin-top:4px">${u.usedThisWeek} of ${u.weeklyCap} in the last 7 days · ${u.seasonUsed} of ${u.seasonCap} this season <a href="/terms#fair-use" target="_blank" title="Fair-use limits">(fair use)</a></p>` : ''}
        ${!pass && b.available ? `<button class="btn btn-primary" id="accBuy" style="margin-top:16px">Get the ${esc(b.passName)}: ${money(b.priceCents)}</button>` : ''}
        ${!pass && !b.available ? `<p class="muted" style="margin-top:14px;font-size:13px">${b.seasonOver ? 'The Season Pass for this season has ended.' : 'Upgrades open soon.'}</p>` : ''}
      </section>
      <section class="card glass">
        <h3>🎁 Invite friends, get gradings</h3>
        <p class="muted">When a friend signs up with your link and finishes their first grading, you <b>both</b> get +${r.bonusPerReferral} gradings${r.maxRewards ? ` (up to ${r.maxRewards} friends)` : ''}.</p>
        <div class="copy-row"><input class="input" id="refLink" value="${esc(r.link)}" readonly aria-label="Your invite link"><button class="btn btn-ghost" id="copyRef">Copy</button></div>
        <p class="muted" style="font-size:13px;margin-top:10px">${r.signups} signed up · ${r.rewarded} earned you a bonus${r.wasReferred ? ' · you joined through a friend\'s link' : ''}</p>
      </section>
    </div>
    ${payments.length ? `<section class="card glass" style="margin-top:18px"><h3>🧾 Purchases</h3>
      ${payments.map((p) => `<div class="summary-row"><span>${esc(fmtDate(p.createdAt))} · ${esc(p.provider === 'manual' ? 'Pass (granted)' : 'Season Pass')}</span><span>${p.amountCents ? money(p.amountCents) : '—'} · ${esc(p.status.replace('_', ' '))}</span></div>`).join('')}
      <p class="muted" style="font-size:12.5px;margin-top:10px">Receipts come from Polar by email. Need a refund? Full refund within ${state.config?.plans?.refundDays ?? 14} days of purchase if you've used ${state.config?.plans?.refundMaxGradings ?? 10} or fewer gradings since buying: see the <a href="/refund" target="_blank" style="color:var(--violet)">refund policy</a>.</p></section>` : ''}
    <details class="collapse glass"><summary>⚠️ Delete my account</summary><div class="inner">
      <p class="muted">This permanently deletes your account, every essay and score, and your usage history. It can't be undone. A Season Pass isn't refunded automatically.</p>
      <div class="copy-row"><input class="input" id="delPass" type="password" autocomplete="current-password" placeholder="Your password"><button class="btn btn-danger" id="delBtn">Delete everything</button></div>
    </div></details>`;

  $('#accBuy')?.addEventListener('click', (e) => startCheckout(e.currentTarget));
  $('#copyRef').onclick = async () => {
    try { await navigator.clipboard.writeText(r.link); toast('Invite link copied'); } catch { $('#refLink').select(); }
  };
  $('#delBtn').onclick = async () => {
    const password = $('#delPass').value;
    if (!password) { toast('Enter your password to confirm.', 'error'); return; }
    if (!(await confirmModal({ title: 'Delete your account?', body: 'Your account, essays, scores and history will be permanently deleted. This cannot be undone.', ok: 'Delete permanently', danger: true }))) return;
    try {
      await api('/api/account/delete', { method: 'POST', body: { password } });
      state.auth = null; state.me = null; storage.del(KEYS.auth); storage.del(KEYS.session);
      location.href = '/';
    } catch (e) { toast(e.message, 'error'); }
  };

  if (params.get('buy') && !pass) startCheckout($('#accBuy'));
  if (params.get('checkout') === 'success' && !pass) {
    // The payment webhook can lag a few seconds behind the redirect; poll until the pass shows up.
    const box = $('#checkoutStatus');
    box.innerHTML = '<div class="guest-note glass"><span class="spin"></span><div class="grow">Payment received. Activating your Season Pass…</div></div>';
    let tries = 0;
    const iv = setInterval(async () => {
      const m2 = await refreshMe();
      if (m2?.usage.plan === 'pass') { clearInterval(iv); toast('🎉 Season Pass active. Good luck in May!'); if (!reduceMotionQ.matches) confetti(); location.hash = '#/account'; }
      else if (++tries > 30) { clearInterval(iv); box.innerHTML = '<div class="guest-note glass"><div class="grow">Your payment is still processing. It usually takes under a minute. Refresh this page soon, or contact support if it doesn\'t show up.</div></div>'; }
    }, 2000);
    onLeave(() => clearInterval(iv));
  }
}

// =========================================================================
// HISTORY
// =========================================================================
async function viewHistory() {
  view.innerHTML = `
    <div class="section-head" style="margin-top:40px"><div><div class="eyebrow">Your work</div><h2>History</h2></div></div>
    <div id="hbody"><div class="empty"><div class="orbit" style="width:70px;height:70px"><div class="core" style="inset:20px"></div><div class="sat"></div></div></div></div>`;
  let attempts = [];
  try {
    if (state.auth) {
      attempts = (await api('/api/attempts')).attempts;
      attempts.forEach((x) => state.cache.set(x.id, x));
    } else {
      attempts = storage.get(KEYS.guest, []);
    }
  } catch (e) {
    $('#hbody').innerHTML = `<div class="empty glass"><div class="big">⚠️</div><p>${esc(e.message)}</p></div>`;
    return;
  }
  const hb = $('#hbody');
  if (!hb) return;
  const guestNote = state.auth ? '' : `<div class="guest-note glass"><span style="font-size:22px">💾</span>
    <div class="grow">Log in to see your saved essays and scores. New here? Sign up free and get ${state.config?.plans?.freeGradings ?? 3} AI gradings.</div>
    <button class="btn btn-primary btn-sm" id="hSignup">Sign up free</button></div>`;

  if (!attempts.length) {
    hb.innerHTML = `${guestNote}<div class="empty glass"><div class="big">🗂️</div><h2>No attempts yet</h2>
      <p class="muted">Write your first response and it'll show up here with its score and feedback.</p>
      <a class="btn btn-primary" href="#/">Start practicing</a></div>`;
    $('#hSignup')?.addEventListener('click', () => openAuth('register'));
    return;
  }
  const pcts = attempts.map((x) => (x.grade.maxScore ? x.grade.score / x.grade.maxScore : 0));
  const avg = pcts.reduce((p, c) => p + c, 0) / pcts.length;
  const totalWords = attempts.reduce((p, x) => p + wordCount(x.response), 0);
  const typesUsed = [...new Set(attempts.map((x) => x.sectionId))];
  const coursesUsed = [...new Set(attempts.map((x) => x.courseId))];
  const filt = { type: 'all', course: 'all' };

  hb.innerHTML = `${guestNote}
    <div class="stat-row">
      <div class="stat glass"><div class="k">Attempts</div><div class="v" id="st1">0</div></div>
      <div class="stat glass"><div class="k">Average</div><div class="v"><span id="st2">0</span>%</div></div>
      <div class="stat glass"><div class="k">Best</div><div class="v"><span id="st3">0</span>%</div></div>
      <div class="stat glass"><div class="k">Words written</div><div class="v" id="st4">0</div></div>
    </div>
    <div class="filters">
      <select class="select" id="fType"><option value="all">All question types</option>${typesUsed.map((t) => `<option value="${t}">${esc(getSection(t)?.name || t)}</option>`).join('')}</select>
      <select class="select" id="fCourse"><option value="all">All classes</option>${coursesUsed.map((c) => `<option value="${c}">${esc(COURSES[c]?.name || c)}</option>`).join('')}</select>
    </div>
    <div class="hist-list" id="hlist"></div>`;
  countUp($('#st1'), attempts.length, 800);
  countUp($('#st2'), Math.round(avg * 100), 1000);
  countUp($('#st3'), Math.round(Math.max(...pcts) * 100), 1000);
  countUp($('#st4'), totalWords, 1200);
  $('#hSignup')?.addEventListener('click', () => openAuth('register'));

  const renderList = () => {
    const list = attempts.filter((x) => (filt.type === 'all' || x.sectionId === filt.type) && (filt.course === 'all' || x.courseId === filt.course));
    $('#hlist').innerHTML = list.map((x, i) => {
      const p = x.grade.maxScore ? x.grade.score / x.grade.maxScore : 0;
      const sec = getSection(x.sectionId);
      return `<div class="hcard glass" data-id="${esc(x.id)}" style="--i:${Math.min(i, 8)}">
        <div class="mini-ring">${ring(p)}<b>${x.grade.score}/${x.grade.maxScore}</b></div>
        <div class="info"><h4><a class="hlink" href="#/result/${esc(x.id)}">${esc(x.prompt.title)}</a></h4>
          <div><span class="badge">${esc(sec?.abbr || '')}</span><span>${esc(COURSES[x.courseId]?.short || '')}</span><span>·</span><span>${timeAgo(x.createdAt)}</span><span>·</span><span>${x.mode === 'guided' ? '🧭' : '🎯'}</span></div></div>
        <button class="icon-btn del" data-del="${esc(x.id)}" title="Delete" aria-label="Delete this attempt">🗑</button>
      </div>`;
    }).join('') || '<p class="muted">No attempts match these filters.</p>';
    $$('.hcard').forEach((c) => (c.onclick = (e) => { if (!e.target.closest('[data-del]')) location.hash = `#/result/${c.dataset.id}`; }));
    $$('[data-del]').forEach((b) => (b.onclick = async (e) => {
      e.stopPropagation();
      if (!(await confirmModal({ title: 'Delete attempt?', body: 'This removes the response and its feedback permanently.', ok: 'Delete', danger: true }))) return;
      const id = b.dataset.del;
      try {
        if (state.auth) await api(`/api/attempts/${id}`, { method: 'DELETE' });
        else storage.set(KEYS.guest, storage.get(KEYS.guest, []).filter((x) => x.id !== id));
        attempts = attempts.filter((x) => x.id !== id);
        state.cache.delete(id);
        renderList();
        toast('Deleted');
      } catch (ex) { toast(ex.message, 'error'); }
    }));
  };
  $('#fType').onchange = (e) => { filt.type = e.target.value; renderList(); };
  $('#fCourse').onchange = (e) => { filt.course = e.target.value; renderList(); };
  renderList();
}

// =========================================================================
// Boot
// =========================================================================
(async function boot() {
  renderNav();
  try { state.config = await api('/api/config'); } catch { /* offline */ }
  if (state.auth) await refreshMe();
  route();
  if (!state.auth && !storage.get(KEYS.welcomed) && !location.hash.startsWith('#/account')) {
    setTimeout(() => { if (!state.auth && !document.querySelector('.modal-back')) openAuth('register', { welcome: true }); }, 1200);
  }
})();
