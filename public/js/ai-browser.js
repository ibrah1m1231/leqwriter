// Free, key-less, login-less AI that runs from the visitor's browser via Pollinations' anonymous tier.
// Calls go straight from the browser (CORS is open), so each visitor uses their own per-IP allowance.
// Anonymous-tier limits (measured): ~1,500 output tokens per reply and about one long reply every
// ~45 s per IP. Rate-limited calls return HTTP 402/429 with a "Retry after Ns" hint, which we honor.
import { resolveSpec } from './data.js';
import {
  PROMPT_SCHEMA, GRADE_SCORE_SCHEMA, buildGenerateMessages, buildGradeMessages,
  jsonInstructions, extractJsonText, normalizePrompt, normalizeGrade, parseUpgrade, feedbackFor,
} from './prompts.js';

const ENDPOINT = 'https://text.pollinations.ai/openai';
const MODEL = 'openai';
const MAX_RETRIES = 4;

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('Aborted', 'AbortError')); }, { once: true });
});

async function countdown(sec, onWait, signal) {
  for (let s = sec; s > 0; s--) { onWait?.(s); await sleep(1000, signal); }
  onWait?.(0);
}

function retryAfter(res, body) {
  const h = Number(res.headers.get('retry-after'));
  const m = String(body?.error?.message || body?.message || '').match(/after\s+(\d+)\s*s/i);
  const sec = h || (m && Number(m[1])) || 45;
  return Math.min(Math.max(sec + 1, 3), 120);
}

async function readStream(res, onDelta) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '', text = '', finish = null;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data || data === '[DONE]') continue;
      try {
        const j = JSON.parse(data);
        const c = j.choices?.[0]?.delta?.content;
        if (c) { text += c; onDelta?.(c); }
        if (j.choices?.[0]?.finish_reason) finish = j.choices[0].finish_reason;
        if (j.error) throw new Error(j.error.message || 'AI error');
      } catch (e) { if (e.message && !/JSON/.test(e.message)) throw e; }
    }
  }
  return { text, finish };
}

async function chat(system, user, { json = false, onDelta, onWait, signal } = {}) {
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    let res;
    try {
      res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          model: MODEL,
          stream: true,
          seed: Math.floor(Math.random() * 1e9), // avoid cached answers
          messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
          ...(json ? { response_format: { type: 'json_object' } } : {}),
        }),
      });
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      if (attempt === MAX_RETRIES) throw new Error('Couldn\'t reach the free AI service. Check your connection (or ad-blocker) and try again.');
      await sleep(2000 * (attempt + 1), signal);
      continue;
    }
    if (res.status === 402 || res.status === 429 || res.status === 503) {
      const body = await res.json().catch(() => ({}));
      if (attempt === MAX_RETRIES) throw new Error('The free AI is busy right now. Please try again in a minute.');
      await countdown(retryAfter(res, body), onWait, signal);
      continue;
    }
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      if (res.status >= 500 && attempt < MAX_RETRIES) { await sleep(3000, signal); continue; }
      throw new Error(body?.error?.message || `The free AI service returned an error (${res.status}).`);
    }
    if ((res.headers.get('content-type') || '').includes('event-stream')) {
      const out = await readStream(res, onDelta);
      if (!out.text.trim()) { if (attempt < MAX_RETRIES) continue; throw new Error('The AI returned an empty reply.'); }
      return out;
    }
    const j = await res.json();
    const text = j.choices?.[0]?.message?.content || '';
    if (text) onDelta?.(text);
    return { text, finish: j.choices?.[0]?.finish_reason };
  }
  throw new Error('The free AI is busy right now. Please try again in a minute.');
}

async function chatJson(system, user, schema, opts) {
  const full = `${user}${jsonInstructions(schema)}`;
  try {
    return extractJsonText((await chat(system, full, { ...opts, json: true })).text);
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    opts.onDelta?.('\u0000reset');
    return extractJsonText((await chat(system, `${full}\n\nIMPORTANT: Keep it SHORT and output only one complete, valid JSON object.`, { ...opts, json: true })).text);
  }
}

/** opts: { onWait(secondsLeft), signal } */
export async function generatePrompt(sel, opts = {}) {
  const { system, user } = buildGenerateMessages(sel, { compact: true });
  const raw = await chatJson(system, user, PROMPT_SCHEMA, opts);
  return normalizePrompt(raw, resolveSpec(sel.sectionId, sel.courseId, sel.variantId).points);
}

/** Phase 1: score, rubric, feedback and annotations. opts: { onDelta, onWait, signal } */
export async function gradeScore(attempt, opts = {}) {
  const { system, user } = buildGradeMessages(attempt, { phase: 'score' });
  const raw = await chatJson(system, user, GRADE_SCORE_SCHEMA, opts);
  return normalizeGrade({ ...raw, revisedResponse: '', revisionNotes: [] });
}

/** Phase 2: upgraded essay + notes (plain text). opts: { onDelta, onWait, signal } */
export async function gradeUpgrade(attempt, grade, opts = {}) {
  const { system, user } = buildGradeMessages(attempt, { phase: 'upgrade', feedback: feedbackFor(grade) });
  const { text, finish } = await chat(system, user, opts);
  const out = parseUpgrade(text);
  if (!out.revisedResponse) throw new Error('The AI didn\'t return an upgraded essay. Try again.');
  return { ...out, truncated: finish === 'length' };
}
