import express from 'express';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStore } from './server/db.js';
import { generatePrompt, gradeResponse, describeAiError, aiInfo } from './server/ai.js';
import { COURSES, getSection, getVariants, resolveSpec } from './public/js/data.js';
import { normalizeGrade, normalizePrompt } from './public/js/prompts.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
let JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  JWT_SECRET = crypto.randomBytes(32).toString('hex');
  console.warn('[auth] JWT_SECRET not set — using a random secret; users will be logged out when the server restarts.');
}

const store = await createStore();
const app = express();
app.set('trust proxy', 1); // Render sits behind a proxy
app.use(compression({ filter: (req, res) => req.path !== '/api/grade' && compression.filter(req, res) }));
app.use(express.json({ limit: '1mb' }));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name });
const signToken = (u) => jwt.sign({ sub: u.id }, JWT_SECRET, { expiresIn: '30d' });

async function optionalAuth(req, _res, next) {
  const h = req.headers.authorization || '';
  if (h.startsWith('Bearer ')) {
    try {
      const { sub } = jwt.verify(h.slice(7), JWT_SECRET);
      req.user = await store.getUserById(sub);
    } catch { /* invalid token → guest */ }
  }
  next();
}
function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please log in.' });
  next();
}
app.use('/api', optionalAuth);

const limiter = (max, what) => rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: max,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => (req.user ? `u:${req.user.id}` : `ip:${req.ip}`),
  validate: { keyGeneratorIpFallback: false },
  message: { error: `You've hit the hourly limit for ${what}. Take a break and try again soon.` },
});
const generateLimit = limiter(Number(process.env.GENERATE_LIMIT_PER_HOUR || 40), 'new prompts');
const gradeLimit = limiter(Number(process.env.GRADE_LIMIT_PER_HOUR || 25), 'grading');
const authLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false });

function validateSelection({ sectionId, courseId, unitId, variantId }) {
  const section = getSection(sectionId);
  if (!section) return 'Unknown question type.';
  if (!section.courses.includes(courseId)) return 'That course does not use this question type.';
  if (unitId && unitId !== 'any' && !COURSES[courseId].units.some((u) => u.id === unitId)) return 'Unknown unit.';
  const variants = getVariants(section, courseId);
  if (variants.length && variantId && !variants.some((v) => v.id === variantId)) return 'Unknown question variant.';
  return null;
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------
app.post('/api/auth/register', authLimit, async (req, res) => {
  const name = String(req.body.name || '').trim().slice(0, 60);
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  if (!name) return res.status(400).json({ error: 'Please enter your name.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Please enter a valid email.' });
  if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
  try {
    const user = await store.createUser({ email, name, passwordHash: await bcrypt.hash(password, 10) });
    res.json({ token: signToken(user), user: publicUser(user) });
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'An account with that email already exists.' });
    console.error(e);
    res.status(500).json({ error: 'Could not create account.' });
  }
});

app.post('/api/auth/login', authLimit, async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const user = await store.getUserByEmail(email);
  if (!user || !(await bcrypt.compare(String(req.body.password || ''), user.passwordHash))) {
    return res.status(401).json({ error: 'Incorrect email or password.' });
  }
  res.json({ token: signToken(user), user: publicUser(user) });
});

app.get('/api/auth/me', requireAuth, (req, res) => res.json({ user: publicUser(req.user) }));

// ---------------------------------------------------------------------------
// AI: generate + grade
// ---------------------------------------------------------------------------
app.get('/api/config', (_req, res) => res.json({ ai: aiInfo, storage: store.kind }));

// Server-side AI only runs when ANTHROPIC_API_KEY is set (or MOCK_AI=on); otherwise the browser does it.
const serverAi = (_req, res, next) => (aiInfo.mode === 'browser'
  ? res.status(409).json({ error: 'This server runs the AI in your browser. Refresh the page.' }) : next());

app.post('/api/generate', serverAi, generateLimit, async (req, res) => {
  const { sectionId, courseId, unitId, variantId, source } = req.body;
  const topic = String(req.body.topic || '').trim().slice(0, 200);
  const invalid = validateSelection(req.body);
  if (invalid) return res.status(400).json({ error: invalid });
  try {
    const prompt = await generatePrompt({ sectionId, courseId, unitId, variantId, topic, source: ['past', 'ai', 'any'].includes(source) ? source : 'any' });
    res.json({ prompt });
  } catch (e) {
    console.error('generate failed', e);
    const { status, message } = describeAiError(e);
    res.status(status).json({ error: message });
  }
});

app.post('/api/grade', serverAi, gradeLimit, async (req, res) => {
  const { sectionId, courseId, unitId, variantId, prompt, mode } = req.body;
  const response = String(req.body.response || '');
  const invalid = validateSelection(req.body);
  if (invalid) return res.status(400).json({ error: invalid });
  if (!prompt || typeof prompt.prompt !== 'string') return res.status(400).json({ error: 'Missing prompt.' });
  if (response.trim().split(/\s+/).length < 5) return res.status(400).json({ error: 'Write a bit more before submitting.' });
  if (response.length > 40000) return res.status(400).json({ error: 'Response is too long.' });

  res.writeHead(200, {
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no',
    Connection: 'keep-alive',
  });
  const send = (obj) => res.write(`${JSON.stringify(obj)}\n`);
  const heartbeat = setInterval(() => send({ t: 'ping' }), 8000);
  const abort = new AbortController();
  res.on('close', () => { if (!res.writableFinished) abort.abort(); });

  try {
    const timeUsedSec = Math.max(0, Math.round(Number(req.body.timeUsedSec) || 0));
    const grade = await gradeResponse(
      { sectionId, courseId, variantId, prompt, response, timeUsedSec },
      (d) => send({ t: 'delta', d }),
      abort.signal,
    );
    const spec = resolveSpec(sectionId, courseId, variantId);
    let attempt = {
      id: crypto.randomUUID(),
      sectionId, courseId, unitId: unitId || 'any', variantId: variantId || null,
      mode: mode === 'guided' ? 'guided' : 'normal',
      topic: String(req.body.topic || '').slice(0, 200),
      timed: req.body.timed !== false,
      timeUsedSec, timeLimitSec: spec.minutes * 60,
      prompt, response, grade,
      createdAt: new Date().toISOString(),
    };
    if (req.user) attempt = await store.addAttempt(req.user.id, attempt);
    send({ t: 'done', attempt, saved: Boolean(req.user) });
  } catch (e) {
    if (!abort.signal.aborted) {
      console.error('grade failed', e);
      send({ t: 'error', error: describeAiError(e).message });
    }
  } finally {
    clearInterval(heartbeat);
    res.end();
  }
});

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------
app.get('/api/attempts', requireAuth, async (req, res) => {
  res.json({ attempts: await store.listAttempts(req.user.id) });
});
app.get('/api/attempts/:id', requireAuth, async (req, res) => {
  const a = await store.getAttempt(req.user.id, req.params.id);
  if (!a) return res.status(404).json({ error: 'Not found' });
  res.json({ attempt: a });
});
app.delete('/api/attempts/:id', requireAuth, async (req, res) => {
  await store.deleteAttempt(req.user.id, req.params.id);
  res.json({ ok: true });
});
// Save an attempt that was graded in the browser (free Pollinations mode)
const saveLimit = limiter(120, 'saving attempts');
app.post('/api/attempts', requireAuth, saveLimit, async (req, res) => {
  const { sectionId, courseId, unitId, variantId } = req.body;
  const invalid = validateSelection(req.body);
  if (invalid) return res.status(400).json({ error: invalid });
  const response = String(req.body.response || '');
  if (response.length > 40000) return res.status(400).json({ error: 'Response is too long.' });
  let grade, prompt;
  try {
    const spec0 = resolveSpec(sectionId, courseId, variantId);
    prompt = normalizePrompt(req.body.prompt, spec0.points);
    grade = normalizeGrade(req.body.grade);
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  const spec = resolveSpec(sectionId, courseId, variantId);
  const attempt = await store.addAttempt(req.user.id, {
    id: crypto.randomUUID(),
    sectionId, courseId, unitId: unitId || 'any', variantId: variantId || null,
    mode: req.body.mode === 'guided' ? 'guided' : 'normal',
    topic: String(req.body.topic || '').slice(0, 200),
    timed: req.body.timed !== false,
    timeUsedSec: Math.max(0, Math.round(Number(req.body.timeUsedSec) || 0)),
    timeLimitSec: spec.minutes * 60,
    prompt, response, grade,
    createdAt: new Date().toISOString(),
  });
  res.json({ attempt });
});

// Attach the upgraded essay (written by a second browser-side AI call) to a saved attempt
app.post('/api/attempts/:id/upgrade', requireAuth, saveLimit, async (req, res) => {
  const a = await store.getAttempt(req.user.id, req.params.id);
  if (!a) return res.status(404).json({ error: 'Not found' });
  const revisedResponse = String(req.body.revisedResponse || '').slice(0, 60000);
  if (!revisedResponse.trim()) return res.status(400).json({ error: 'Missing upgraded essay.' });
  const notes = Array.isArray(req.body.revisionNotes) ? req.body.revisionNotes.slice(0, 20) : [];
  a.grade = {
    ...a.grade,
    revisedResponse,
    revisionNotes: notes.map((n) => ({ change: String(n?.change || '').slice(0, 500), why: String(n?.why || '').slice(0, 500) })).filter((n) => n.change),
  };
  await store.updateAttempt(req.user.id, a.id, a);
  res.json({ attempt: a });
});

// Move guest attempts (kept in the browser) into the account
app.post('/api/attempts/import', requireAuth, async (req, res) => {
  const list = Array.isArray(req.body.attempts) ? req.body.attempts.slice(0, 200) : [];
  let imported = 0;
  for (const a of list) {
    if (!a || !getSection(a.sectionId) || !a.grade || typeof a.response !== 'string') continue;
    await store.addAttempt(req.user.id, a);
    imported++;
  }
  res.json({ imported });
});

app.get('/api/health', (_req, res) => res.json({ ok: true }));

// ---------------------------------------------------------------------------
// Static frontend
// ---------------------------------------------------------------------------
app.use(express.static(path.join(here, 'public'), { maxAge: '1h', index: 'index.html' }));
app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(path.join(here, 'public', 'index.html')));
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

app.listen(PORT, () => {
  console.log(`AP FRQ Studio running on http://localhost:${PORT}`);
  console.log(`AI: ${aiInfo.mode === 'server' ? `server (${aiInfo.model})` : aiInfo.mode === 'mock' ? 'demo/mock' : 'in-browser via Pollinations (free, no API key or login)'} · storage: ${store.kind}`);
});
