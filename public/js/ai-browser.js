// Free, key-less AI that runs in the visitor's browser via Puter.js (https://puter.com).
// Puter uses a "user-pays" model: each visitor signs in to a free Puter account once,
// and usage counts against their own free allowance, so the site owner needs no API key.
import { resolveSpec } from './data.js';
import {
  PROMPT_SCHEMA, GRADE_SCHEMA, buildGenerateMessages, buildGradeMessages,
  jsonInstructions, extractJsonText, normalizePrompt, normalizeGrade,
} from './prompts.js';

const PUTER_SRC = 'https://js.puter.com/v2/';
// Tried in order until one works; the one that works is remembered. null = Puter's default model.
const MODELS = ['claude-sonnet-4-5', 'claude-sonnet-4', 'claude-3-7-sonnet', 'gpt-4o', null];
const MODEL_KEY = 'frq.puterModel';
const MAX_TOKENS = 8000;

let loading = null;
export function loadPuter() {
  if (window.puter) return Promise.resolve(window.puter);
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = PUTER_SRC;
      s.async = true;
      s.onload = () => (window.puter ? resolve(window.puter) : reject(new Error('Puter.js loaded but is unavailable.')));
      s.onerror = () => { loading = null; reject(new Error('Couldn\'t load the free AI service (js.puter.com). Check your connection or turn off ad-blockers for this site.')); };
      document.head.appendChild(s);
    });
  }
  return loading;
}

export async function isConnected() {
  try {
    const p = await loadPuter();
    return Boolean(await p.auth.isSignedIn());
  } catch { return false; }
}

// Must be called directly from a click handler so the sign-in popup isn't blocked.
export async function connect() {
  const p = window.puter || (await loadPuter());
  await p.auth.signIn();
  return Boolean(await p.auth.isSignedIn());
}

function errMessage(e) {
  const m = e?.error?.message || e?.message || (typeof e === 'string' ? e : '');
  if (/insufficient|funds|quota|limit|credit/i.test(m)) {
    return 'You\'ve used up your free AI allowance on Puter for now. Try again later, or top up at puter.com.';
  }
  return m || 'The free AI service returned an error. Please try again.';
}

function textOf(resp) {
  const c = resp?.message?.content;
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map((b) => b?.text || '').join('');
  if (typeof resp === 'string') return resp;
  return resp?.text || String(resp ?? '');
}

async function runModel(p, model, text, onDelta) {
  const opts = { stream: true, max_tokens: MAX_TOKENS };
  if (model) opts.model = model;
  const resp = await p.ai.chat(text, opts);
  let out = '';
  if (resp && typeof resp[Symbol.asyncIterator] === 'function') {
    for await (const part of resp) {
      const t = part?.text;
      if (t) { out += t; onDelta?.(t); }
    }
  } else {
    out = textOf(resp);
    if (out) onDelta?.(out);
  }
  if (!out.trim()) throw new Error('The AI returned an empty response.');
  return out;
}

async function chat(text, onDelta) {
  const p = await loadPuter();
  let saved = null;
  try { saved = localStorage.getItem(MODEL_KEY); } catch { /* ignore */ }
  const list = saved ? [saved === 'default' ? null : saved, ...MODELS.filter((m) => (m ?? 'default') !== saved)] : MODELS;
  let lastErr;
  for (const model of list) {
    let streamed = false;
    try {
      const out = await runModel(p, model, text, (t) => { streamed = true; onDelta?.(t); });
      try { localStorage.setItem(MODEL_KEY, model ?? 'default'); } catch { /* ignore */ }
      return out;
    } catch (e) {
      lastErr = e;
      // A failure after output started, or a quota problem, won't be fixed by another model.
      if (streamed || /insufficient|funds|quota/i.test(errMessage(e))) break;
    }
  }
  throw new Error(errMessage(lastErr));
}

async function chatJson(system, user, schema, onDelta) {
  const text = `${system}\n\n${user}${jsonInstructions(schema)}`;
  try {
    return extractJsonText(await chat(text, onDelta));
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    // One retry when the model's JSON came back malformed
    onDelta?.('\u0000reset');
    return extractJsonText(await chat(`${text}\n\nIMPORTANT: Your previous reply was not valid JSON. Output only the JSON object.`, onDelta));
  }
}

export async function generatePrompt(opts) {
  const { system, user } = buildGenerateMessages(opts);
  const raw = await chatJson(system, user, PROMPT_SCHEMA);
  return normalizePrompt(raw, resolveSpec(opts.sectionId, opts.courseId, opts.variantId).points);
}

export async function gradeResponse(opts, onDelta) {
  const { system, user } = buildGradeMessages(opts);
  const raw = await chatJson(system, user, GRADE_SCHEMA, onDelta);
  return normalizeGrade(raw);
}
