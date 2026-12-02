import { CATEGORIES, COURSES, SECTIONS, getSection, getVariants, resolveSpec } from './data.js';
import {
  $, $$, esc, fmtTime, timeAgo, wordCount, storage, toast, scoreColor, ring,
  renderDiff, renderAnnotated, confetti, countUp,
} from './util.js';
import * as browserAI from './ai-browser.js';

// =========================================================================
// State
// =========================================================================
const KEYS = { auth: 'frq.auth', session: 'frq.session', guest: 'frq.guestAttempts', prefs: 'frq.prefs', welcomed: 'frq.welcomed' };
const state = {
  auth: storage.get(KEYS.auth),
  config: null,
  session: storage.get(KEYS.session),
  cache: new Map(),
  homeCat: 'all',
};
let cleanups = [];
const onLeave = (fn) => cleanups.push(fn);
const hueOf = (section) => CATEGORIES.find((c) => c.id === section.category)?.hue ?? 265;
const saveSession = () => (state.session ? storage.set(KEYS.session, state.session) : storage.del(KEYS.session));
const aiMode = () => state.config?.ai?.mode || 'browser';

// =========================================================================
// API
// =========================================================================
async function api(path, { method = 'GET', body, raw = false } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (state.auth?.token) headers.Authorization = `Bearer ${state.auth.token}`;
  const res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  if (raw) return res;
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && state.auth && path !== '/api/auth/login') { logout(true); }
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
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
  const hash = location.hash.replace(/^#/, '') || '/';
  const parts = hash.split('/').filter(Boolean);
  $$('.nav-links a').forEach((a) => a.classList.toggle('active',
    (a.dataset.nav === 'history' && parts[0] === 'history') || (a.dataset.nav === 'home' && parts[0] !== 'history')));

  view.classList.remove('enter');
  void view.offsetWidth;
  view.classList.add('enter');
  window.scrollTo({ top: 0, behavior: 'instant' });

  if (!parts.length) return viewHome();
  if (parts[0] === 'practice' && parts[1]) return viewSetup(parts[1]);
  if (parts[0] === 'write') return viewWrite();
  if (parts[0] === 'result' && parts[1]) return viewResult(parts[1]);
  if (parts[0] === 'history') return viewHistory();
  location.hash = '#/';
}
window.addEventListener('hashchange', route);

// =========================================================================
// Nav / auth
// =========================================================================
function renderNav() {
  const el = $('#navUser');
  if (state.auth?.user) {
    const u = state.auth.user;
    el.innerHTML = `
      <div class="user-chip">
        <button class="avatar" id="userBtn" aria-label="Account menu">${esc(u.name.trim()[0]?.toUpperCase() || '?')}</button>
        <span class="uname">${esc(u.name)}</span>
        <div class="menu" id="userMenu">
          <div class="menu-email">${esc(u.email)}</div>
          <a href="#/history">My history</a>
          <button id="logoutBtn">Log out</button>
        </div>
      </div>`;
    $('#userBtn').onclick = (e) => { e.stopPropagation(); $('#userMenu').classList.toggle('open'); };
    $('#logoutBtn').onclick = () => logout();
  } else {
    el.innerHTML = `<span class="muted guest-label" style="font-size:13px">Guest</span>
      <button class="btn btn-ghost btn-sm" id="loginBtn">Log in</button>
      <button class="btn btn-primary btn-sm" id="signupBtn">Sign up</button>`;
    $('#loginBtn').onclick = () => openAuth('login');
    $('#signupBtn').onclick = () => openAuth('register');
  }
}
document.addEventListener('click', () => $('#userMenu')?.classList.remove('open'));

function logout(expired = false) {
  state.auth = null;
  storage.del(KEYS.auth);
  state.cache.clear();
  renderNav();
  toast(expired ? 'Your session expired — please log in again.' : 'Logged out. You\'re now in guest mode.');
  if (!expired) route();
}

async function afterLogin(data) {
  state.auth = { token: data.token, user: data.user };
  storage.set(KEYS.auth, state.auth);
  storage.set(KEYS.welcomed, true);
  renderNav();
  closeModal();
  const guest = storage.get(KEYS.guest, []);
  if (guest.length) {
    try {
      const { imported } = await api('/api/attempts/import', { method: 'POST', body: { attempts: guest } });
      storage.del(KEYS.guest);
      if (imported) toast(`Moved ${imported} guest attempt${imported > 1 ? 's' : ''} into your account.`);
    } catch (e) { toast(`Couldn't sync guest history: ${e.message}`, 'error'); }
  }
  toast(`Welcome, ${data.user.name.split(' ')[0]}! Your work will be saved.`);
  route();
}

// =========================================================================
// Modals
// =========================================================================
function openModal(inner, { onClose } = {}) {
  const root = $('#modalRoot');
  root.innerHTML = `<div class="modal-back"><div class="modal glass" role="dialog" aria-modal="true">${inner}</div></div>`;
  const back = $('.modal-back', root);
  const close = () => { root.innerHTML = ''; onClose?.(); };
  back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
  $$('[data-close]', root).forEach((b) => (b.onclick = close));
  return { el: $('.modal', root), close };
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

function openAuth(mode = 'login', { welcome = false } = {}) {
  const render = (m) => {
    const isReg = m === 'register';
    return `
      <button class="icon-btn close" data-close aria-label="Close">✕</button>
      <div class="eyebrow">${welcome ? 'Welcome to FRQ Studio' : isReg ? 'Create account' : 'Welcome back'}</div>
      <h2 style="margin-top:8px">${isReg ? 'Save every essay & score' : 'Log in to your account'}</h2>
      <p class="sub">${isReg ? 'Your attempts, feedback and upgrades sync to your account.' : 'Pick up where you left off.'}</p>
      <div class="seg auth-tabs" id="authSeg"><span class="seg-ink"></span>
        <button type="button" data-m="login" class="${!isReg ? 'active' : ''}">Log in</button>
        <button type="button" data-m="register" class="${isReg ? 'active' : ''}">Sign up</button>
      </div>
      <form id="authForm" novalidate>
        ${isReg ? '<div class="field"><label for="aName">Name</label><input class="input" id="aName" autocomplete="name" placeholder="Your name" required></div>' : ''}
        <div class="field"><label for="aEmail">Email</label><input class="input" id="aEmail" type="email" autocomplete="email" placeholder="you@school.edu" required></div>
        <div class="field"><label for="aPass">Password</label><input class="input" id="aPass" type="password" autocomplete="${isReg ? 'new-password' : 'current-password'}" placeholder="${isReg ? 'At least 8 characters' : '••••••••'}" required></div>
        <div class="form-err" id="authErr"></div>
        <button class="btn btn-primary btn-lg" type="submit">${isReg ? 'Create account' : 'Log in'}</button>
      </form>
      <div class="divider">or</div>
      <button class="btn btn-ghost" data-close>Continue as guest</button>
      <p class="alt" style="font-size:12px">Guest work is saved in this browser only.</p>`;
  };
  const m = openModal(render(mode), { onClose: () => storage.set(KEYS.welcomed, true) });
  const wire = (cur) => {
    const seg = $('#authSeg', m.el);
    placeInk(seg);
    $$('[data-m]', seg).forEach((b) => (b.onclick = () => { m.el.innerHTML = render(b.dataset.m); $$('[data-close]', m.el).forEach((x) => (x.onclick = m.close)); wire(b.dataset.m); }));
    $('#authForm', m.el).onsubmit = async (e) => {
      e.preventDefault();
      const btn = $('button[type=submit]', m.el);
      const err = $('#authErr', m.el);
      err.textContent = '';
      btn.disabled = true; btn.textContent = 'One sec…';
      try {
        const body = { email: $('#aEmail', m.el).value, password: $('#aPass', m.el).value };
        if (cur === 'register') body.name = $('#aName', m.el).value;
        const data = await api(cur === 'register' ? '/api/auth/register' : '/api/auth/login', { method: 'POST', body });
        await afterLogin(data);
      } catch (ex) {
        err.textContent = ex.message;
        btn.disabled = false; btn.textContent = cur === 'register' ? 'Create account' : 'Log in';
      }
    };
    setTimeout(() => $('input', m.el)?.focus(), 50);
  };
  wire(mode);
}

// Segmented-control / tab "ink" indicator
function placeInk(container) {
  const ink = $('.seg-ink, .tab-ink', container);
  const active = $('button.active', container);
  if (!ink || !active) return;
  ink.style.left = `${active.offsetLeft}px`;
  ink.style.width = `${active.offsetWidth}px`;
  ink.style.top = `${active.offsetTop}px`;
  ink.style.height = `${active.offsetHeight}px`;
}

// 3D tilt + spotlight (one style write per frame, rect cached on enter)
const canHover = matchMedia('(hover: hover) and (pointer: fine)').matches;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
function tilt(el, max = 6) {
  if (!canHover || reduceMotion) return;
  let rect = null, raf = 0, x = 0.5, y = 0.5;
  const paint = () => {
    raf = 0;
    el.style.setProperty('--mx', `${x * 100}%`);
    el.style.setProperty('--my', `${y * 100}%`);
    el.style.transform = `perspective(1000px) rotateX(${(0.5 - y) * max}deg) rotateY(${(x - 0.5) * max}deg) translate3d(0, -4px, 0)`;
  };
  el.addEventListener('mouseenter', () => { rect = el.getBoundingClientRect(); });
  el.addEventListener('mousemove', (e) => {
    if (!rect) rect = el.getBoundingClientRect();
    x = (e.clientX - rect.left) / rect.width; y = (e.clientY - rect.top) / rect.height;
    if (!raf) raf = requestAnimationFrame(paint);
  }, { passive: true });
  el.addEventListener('mouseleave', () => { if (raf) cancelAnimationFrame(raf); raf = 0; rect = null; el.style.transform = ''; });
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

// Pause the animated backdrop under full-screen overlays/modals and in hidden tabs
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
      <div class="pill"><b>NEW</b> Graded on the official College Board rubrics</div>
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

  $('#startBtn').onclick = () => $('#types').scrollIntoView({ behavior: 'smooth' });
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
        <a class="tcard" href="#/practice/${s.id}" style="--hue:${cat.hue};--i:${i++}">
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
      <button class="btn btn-primary btn-lg" id="genBtn">Generate my prompt ✦</button>
      <div class="note">${state.auth ? 'Your attempt will be saved to your account.' : 'Guest mode — saved in this browser.'}</div>`;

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
    $('#genBtn').onclick = () => generate(section, setup);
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
  let waiting = false;
  const iv = setInterval(() => { if (waiting) return; mi = Math.min(mi + 1, GEN_MSGS.length - 1); $('#lmsg', overlay).innerHTML = `<span>${GEN_MSGS[mi]}</span>`; }, 2600);
  const onWait = (sec) => {
    waiting = sec > 0;
    $('#lmsg', overlay).textContent = sec > 0 ? `Free AI is cooling down… starting in ${sec}s` : GEN_MSGS[mi];
  };
  try {
    const genBody = { sectionId: section.id, courseId: setup.courseId, unitId: setup.unitId, variantId: setup.variantId, topic: setup.topic.trim().slice(0, 200), source: setup.source };
    const prompt = aiMode() === 'browser'
      ? await browserAI.generatePrompt(genBody, { onWait })
      : (await api('/api/generate', { method: 'POST', body: genBody })).prompt;
    const spec = resolveSpec(section.id, setup.courseId, setup.variantId);
    state.session = {
      sectionId: section.id, courseId: setup.courseId, unitId: setup.unitId, variantId: setup.variantId,
      topic: setup.topic, mode: setup.mode, timed: setup.timed, limitSec: spec.minutes * 60,
      prompt, response: '', elapsed: 0, running: true, timeUpShown: false, hintsShown: false,
    };
    saveSession();
    location.hash = '#/write';
  } catch (e) {
    toast(e.message, 'error', 6000);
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
    </div>
    <div class="write-grid ${s.mode === 'guided' ? 'guided' : ''}" id="wgrid">
      <aside class="panel glass">${promptPanelHtml(s.prompt, s.sectionId)}</aside>
      <div class="editor-wrap glass">
        <div class="editor-head"><span>Your response</span><span class="saved" id="saved">Draft saved</span></div>
        <textarea class="editor ${section.id === 'csa' ? 'code' : ''}" id="editor" spellcheck="${section.id !== 'csa'}" placeholder="${esc(PLACEHOLDERS[section.id] || 'Start writing your response…')}"></textarea>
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
  $('#submitBtn').onclick = async () => {
    if (wordCount(editor.value) < 5) { toast('Write a little more before submitting.', 'error'); return; }
    if (s.timed && s.elapsed < s.limitSec * 0.5 && wordCount(editor.value) < 80) {
      const ok = await confirmModal({ title: 'Submit already?', body: `You still have ${fmtTime(s.limitSec - s.elapsed)} left and ${wordCount(editor.value)} words. Submit anyway?`, ok: 'Submit' });
      if (!ok) return;
    }
    submit();
  };

  async function submit() {
    s.running = false;
    s.response = editor.value;
    saveSession();
    await gradeSession(s);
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
  const creep = setInterval(() => { if (!buf) { fakeP = Math.min(fakeP + 0.6, 12); pbar.style.width = `${fakeP}%`; } }, 400);

  const body = {
    sectionId: s.sectionId, courseId: s.courseId, unitId: s.unitId, variantId: s.variantId,
    mode: s.mode, topic: s.topic, timed: s.timed, prompt: s.prompt, response: s.response, timeUsedSec: Math.round(s.elapsed),
  };
  const onDelta = (d) => {
    if (d === '\u0000reset') { buf = ''; return; }
    buf += d;
    pbar.style.width = `${Math.max(fakeP, Math.min(97, 12 + (buf.length / expected) * 85))}%`;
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
    let result;
    if (aiMode() === 'browser') {
      const onWait = (sec) => { $('#eSum', overlay).textContent = sec > 0 ? `Free AI is cooling down — grading starts in ${sec}s…` : 'Reading every sentence against the official rubric…'; };
      const grade = await browserAI.gradeScore(body, { onDelta, onWait });
      result = await saveBrowserAttempt(body, grade);
    } else {
      result = await streamServerGrade(body, onDelta);
    }
    if (!result) throw new Error('Grading was interrupted. Your draft is safe — try submitting again.');
    pbar.style.width = '100%';
    setStage(5);
    const attempt = result.attempt;
    if (!result.saved) {
      const guest = storage.get(KEYS.guest, []);
      guest.unshift(attempt);
      storage.set(KEYS.guest, guest.slice(0, 100));
    }
    state.cache.set(attempt.id, attempt);
    state.session = null;
    saveSession();
    await new Promise((r) => setTimeout(r, 450));
    overlay.remove();
    location.hash = `#/result/${attempt.id}`;
    if (aiMode() === 'browser') startUpgrade(attempt);
  } catch (e) {
    overlay.remove();
    toast(e.message, 'error', 7000);
  } finally {
    clearInterval(creep);
  }
}

async function streamServerGrade(body, onDelta) {
  const res = await api('/api/grade', { method: 'POST', raw: true, body });
  if (!res.ok) { const j = await res.json().catch(() => ({})); throw new Error(j.error || `Grading failed (${res.status})`); }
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

// Browser-mode grading: save to the account if logged in, otherwise build the attempt locally.
async function saveBrowserAttempt(body, grade) {
  if (state.auth) {
    try {
      const { attempt } = await api('/api/attempts', { method: 'POST', body: { ...body, grade } });
      return { attempt, saved: true };
    } catch (e) {
      toast(`Graded, but couldn't save to your account (${e.message}). Kept in this browser.`, 'error', 6000);
    }
  }
  const spec = resolveSpec(body.sectionId, body.courseId, body.variantId);
  const attempt = {
    id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    ...body, unitId: body.unitId || 'any', variantId: body.variantId || null,
    timeLimitSec: spec.minutes * 60, grade, createdAt: new Date().toISOString(),
  };
  return { attempt, saved: false };
}

// Browser mode writes the upgraded essay as a second, background AI call (the free tier caps reply length).
const upgrades = new Map(); // attemptId -> { running, text, wait, error }

function startUpgrade(attempt) {
  if (upgrades.get(attempt.id)?.running) return;
  const job = { running: true, text: '', wait: 0, error: null };
  upgrades.set(attempt.id, job);
  const notify = () => state.onUpgrade?.(attempt.id);
  browserAI.gradeUpgrade(attempt, attempt.grade, {
    onDelta: (d) => { job.text += d; job.wait = 0; notify(); },
    onWait: (sec) => { job.wait = sec; notify(); },
  }).then(async (u) => {
    attempt.grade.revisedResponse = u.revisedResponse;
    attempt.grade.revisionNotes = u.revisionNotes;
    job.running = false;
    await persistUpgrade(attempt);
    notify();
  }).catch((e) => {
    job.running = false;
    job.error = e.message || 'Couldn\'t write the upgraded version.';
    notify();
  });
}

async function persistUpgrade(a) {
  state.cache.set(a.id, a);
  const guest = storage.get(KEYS.guest, []);
  const i = guest.findIndex((x) => x.id === a.id);
  if (i >= 0) { guest[i] = a; storage.set(KEYS.guest, guest); return; }
  if (state.auth) {
    try {
      await api(`/api/attempts/${a.id}/upgrade`, { method: 'POST', body: { revisedResponse: a.grade.revisedResponse, revisionNotes: a.grade.revisionNotes } });
    } catch (e) { toast(`Couldn't save the upgraded essay: ${e.message}`, 'error'); }
  }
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
    const job = upgrades.get(a.id);
    extra.innerHTML = '';
    if (job?.running) {
      const live = job.text.split(/\n?\s*===\s*NOTES/i)[0];
      ebody.innerHTML = `<div class="essay-body"><div class="essay-text">
          <div class="upg-status"><span class="spin"></span>${job.wait > 0 ? `Free AI is cooling down — your upgrade starts in ${job.wait}s` : 'Writing your upgraded essay…'}</div>${esc(live)}<span class="caret"></span></div>
        <div class="essay-side"><p class="muted" style="font-size:13px">The upgraded version keeps your wording where it works and adds what the rubric is missing. Notes appear when it's done.</p></div></div>`;
    } else {
      ebody.innerHTML = `<div class="empty"><div class="big">✨</div>
        <p class="muted">${job?.error ? esc(job.error) : 'No upgraded version yet.'}</p>
        <button class="btn btn-primary" id="doUpgrade">${job?.error ? 'Try again' : 'Write upgraded version'}</button></div>`;
      $('#doUpgrade').onclick = () => { startUpgrade(a); pending(); };
    }
  }
  let current = 'ann', raf = 0;
  $$('#etabs .tab').forEach((b) => (b.onclick = () => {
    $$('#etabs .tab').forEach((x) => x.classList.toggle('active', x === b));
    current = b.dataset.tab;
    tabs[current]();
  }));
  tabs.ann();
  state.onUpgrade = (uid) => {
    if (uid !== a.id || raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      const job = upgrades.get(a.id);
      if (current !== 'ann') tabs[current]();
      else if (job && !job.running && g.revisedResponse && !job.toasted) { job.toasted = true; toast('✨ Your upgraded essay is ready — see the other tabs.'); }
    });
  };
  onLeave(() => { state.onUpgrade = null; });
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
    <div class="grow">You're in guest mode — this history lives only in this browser. Create an account to save it everywhere.</div>
    <button class="btn btn-primary btn-sm" id="hSignup">Sign up</button></div>`;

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
      return `<div class="hcard glass" data-id="${esc(x.id)}" style="--i:${i}">
        <div class="mini-ring">${ring(p)}<b>${x.grade.score}/${x.grade.maxScore}</b></div>
        <div class="info"><h4>${esc(x.prompt.title)}</h4>
          <div><span class="badge">${esc(sec?.abbr || '')}</span><span>${esc(COURSES[x.courseId]?.short || '')}</span><span>·</span><span>${timeAgo(x.createdAt)}</span><span>·</span><span>${x.mode === 'guided' ? '🧭' : '🎯'}</span></div></div>
        <button class="icon-btn del" data-del="${esc(x.id)}" title="Delete">🗑</button>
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
  if (state.auth) {
    try { const { user } = await api('/api/auth/me'); state.auth.user = user; storage.set(KEYS.auth, state.auth); renderNav(); } catch { /* handled */ }
  }
  route();
  if (!state.auth && !storage.get(KEYS.welcomed) && !location.hash.startsWith('#/write')) {
    setTimeout(() => openAuth('register', { welcome: true }), 900);
  }
})();
