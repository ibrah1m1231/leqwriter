// All AI calls: Anthropic Messages API through the official SDK, on the server only.
// The API key comes from process.env.ANTHROPIC_API_KEY and never leaves this process: it is not sent to
// browsers, put in API responses or error messages, or logged.
import Anthropic from '@anthropic-ai/sdk';
import { resolveSpec } from '../public/js/data.js';
import { PROMPT_SCHEMA, GRADE_SCHEMA, buildGenerateMessages, buildGradeMessages, normalizePrompt, normalizeGrade, AiOutputError } from './prompts.js';
import { mockPrompt, mockGrade } from './mock.js';
import { config } from './config.js';

const env = process.env;
const num = (v, d) => (v === undefined || v === '' || !Number.isFinite(Number(v)) ? d : Number(v));

export const MODEL = env.ANTHROPIC_MODEL || 'claude-opus-5-5';
const GEN_EFFORT = env.AI_GENERATE_EFFORT || 'low';
const GRADE_EFFORT = env.AI_GRADE_EFFORT || 'medium';
const GRADE_MAX_TOKENS = num(env.AI_GRADE_MAX_TOKENS, 16000); // score + breakdown + annotations + upgraded essay, plus thinking
const GENERATE_MAX_TOKENS = num(env.AI_GENERATE_MAX_TOKENS, 12000); // DBQs carry 7 documents
const TIMEOUT_MS = num(env.ANTHROPIC_TIMEOUT_MS, 180_000); // whole request, streaming included
const OVERLOAD_RETRY_DELAY_MS = num(env.AI_OVERLOAD_RETRY_DELAY_MS, 2000);
const USE_FALLBACKS = env.AI_FALLBACKS !== 'off';

const hasKey = () => Boolean(env.ANTHROPIC_API_KEY);
// MOCK_AI=on gives zero-cost placeholder prompts/grades for local development and tests. Never in production,
// and never when a key is set: there is exactly one real AI path.
const mockAllowed = () => !hasKey() && env.MOCK_AI === 'on' && !config.isProduction;

/** 'server' (Anthropic), 'mock' (local placeholders) or 'off' (no key: grading unavailable). */
export function aiStatus() {
  if (hasKey()) return { mode: 'server', model: MODEL };
  if (mockAllowed()) return { mode: 'mock', model: 'mock' };
  return { mode: 'off', model: null };
}

let client = null;
let testClient = null;
/** Tests only: replace the SDK client with a fake. Pass null to restore. */
export function setAnthropicClientForTests(fake) { testClient = fake; }

function getClient() {
  if (testClient) return testClient;
  // maxRetries 0: the SDK would otherwise retry on its own (up to twice). We retry at most once, ourselves, below.
  client ??= new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, timeout: TIMEOUT_MS, maxRetries: 0 });
  return client;
}

export class AiUnavailableError extends Error {
  constructor(message = 'ANTHROPIC_API_KEY is not set') { super(message); this.name = 'AiUnavailableError'; this.code = 'ai_unavailable'; }
}

let lastMissingKeyLog = 0;
export function logMissingKey() {
  if (Date.now() - lastMissingKeyLog < 60_000) return;
  lastMissingKeyLog = Date.now();
  console.error('[ai] ANTHROPIC_API_KEY is not set: grading and prompt generation are unavailable until it is configured.');
}

// ---------------------------------------------------------------------------
// API calls
// ---------------------------------------------------------------------------
function requestParams({ system, user, schema, effort, maxTokens }) {
  const params = {
    model: MODEL,
    max_tokens: maxTokens,
    system,
    messages: [{ role: 'user', content: user }],
    output_config: { effort, format: { type: 'json_schema', schema } },
  };
  if (USE_FALLBACKS) {
    params.betas = ['server-side-fallback-2026-07-01'];
    params.fallbacks = 'default';
  }
  return params;
}

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); reject(new Anthropic.APIUserAbortError()); }, { once: true });
});

/**
 * One streamed request. Retries ONCE, and only when the first attempt definitively failed before producing
 * anything: an HTTP 529 "overloaded" response, which means the request was not processed and nothing was billed.
 * Errors in the middle of a stream are never retried (the model may already have produced billed output).
 */
async function streamOnce(params, { onText, signal } = {}) {
  for (let attempt = 1; ; attempt++) {
    let produced = false;
    try {
      const stream = getClient().beta.messages.stream(params, { signal });
      stream.on('text', (t) => { produced = true; onText?.(t); });
      return await stream.finalMessage();
    } catch (e) {
      const overloadedBeforeOutput = e instanceof Anthropic.APIError && e.status === 529 && !produced;
      if (attempt === 1 && overloadedBeforeOutput && !signal?.aborted) {
        console.warn(`[ai] overloaded (529), retrying once in ${OVERLOAD_RETRY_DELAY_MS}ms`);
        await sleep(OVERLOAD_RETRY_DELAY_MS, signal);
        continue;
      }
      throw e;
    }
  }
}

function extractJson(message) {
  const fail = (err) => Object.assign(err, { usage: message.usage, model: message.model });
  if (message.stop_reason === 'refusal') throw fail(Object.assign(new Error('Model refused the request'), { code: 'ai_refusal' }));
  if (message.stop_reason === 'max_tokens') throw fail(new AiOutputError('Output hit max_tokens before the JSON was complete'));
  const text = (message.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  try { return JSON.parse(text); } catch { throw fail(new AiOutputError('Output was not valid JSON')); }
}

/** Resolves { prompt, usage, model }. usage = Anthropic usage object (input_tokens, output_tokens, cache_*). */
export async function generatePrompt(opts) {
  const { mode } = aiStatus();
  if (mode === 'mock') return mockPrompt(opts);
  if (mode === 'off') { logMissingKey(); throw new AiUnavailableError(); }
  const { system, user } = buildGenerateMessages(opts);
  const message = await streamOnce(requestParams({ system, user, schema: PROMPT_SCHEMA, effort: GEN_EFFORT, maxTokens: GENERATE_MAX_TOKENS }));
  let prompt;
  try {
    prompt = normalizePrompt(extractJson(message), resolveSpec(opts.sectionId, opts.courseId, opts.variantId).points);
  } catch (e) { e.usage ??= message.usage; e.model ??= message.model; throw e; }
  return { prompt, usage: message.usage, model: message.model || MODEL };
}

/** Streams grading: calls onDelta(textChunk) as JSON is produced; resolves with { grade, usage, model }. */
export async function gradeResponse(opts, onDelta, signal) {
  const { mode } = aiStatus();
  if (mode === 'mock') return mockGrade(opts, onDelta);
  if (mode === 'off') { logMissingKey(); throw new AiUnavailableError(); }
  const { system, user } = buildGradeMessages(opts);
  const message = await streamOnce(
    requestParams({ system, user, schema: GRADE_SCHEMA, effort: GRADE_EFFORT, maxTokens: GRADE_MAX_TOKENS }),
    { onText: onDelta, signal },
  );
  let grade;
  try { grade = normalizeGrade(extractJson(message)); } catch (e) { e.usage ??= message.usage; e.model ??= message.model; throw e; }
  return { grade, usage: message.usage, model: message.model || MODEL };
}

// ---------------------------------------------------------------------------
// Errors: friendly, non-revealing messages for users; the real cause goes to the server log only.
// ---------------------------------------------------------------------------
const MSG = {
  busy: 'Grading is busy right now. Please try again in a minute.',
  unavailable: 'Grading is temporarily unavailable. Please try again later.',
  malformed: 'The grader returned an incomplete result. Please try again.',
  refusal: "The grader couldn't process this response. Try rephrasing your topic or response.",
};
const NOT_COUNTED = { grade: " This didn't use up a grading.", generate: '' };

/** Classifies an error from generatePrompt/gradeResponse. Never includes provider messages or secrets. */
export function describeAiError(error, { kind = 'grade' } = {}) {
  const tail = NOT_COUNTED[kind] ?? '';
  const out = (status, code, msg, retryable) => ({ status, code, retryable, message: `${msg}${tail}` });
  if (error instanceof AiUnavailableError) return out(503, 'ai_unavailable', MSG.unavailable, true);
  if (error instanceof AiOutputError) return out(502, 'ai_malformed', MSG.malformed, true);
  if (error?.code === 'ai_refusal') return out(422, 'ai_refusal', MSG.refusal, false);
  if (error instanceof Anthropic.APIUserAbortError) return out(499, 'aborted', 'Grading was cancelled.', true);
  if (error instanceof Anthropic.RateLimitError || error?.status === 529 || error instanceof Anthropic.InternalServerError
    || error instanceof Anthropic.APIConnectionError) {
    return out(503, 'ai_busy', MSG.busy, true); // includes timeouts and mid-stream errors
  }
  if (error instanceof Anthropic.APIError) {
    // 401 bad key, 403 permission, 404 unknown model, 400 incl. "credit balance is too low": operator problems.
    return out(503, 'ai_unavailable', MSG.unavailable, true);
  }
  return out(500, 'ai_error', MSG.unavailable, true);
}

/** One log line with what an operator needs (class, HTTP status, provider error type, request id). No key, no essay text. */
export function logAiError(where, error) {
  const type = error?.error?.error?.type || error?.code || '';
  const reqId = error?.requestID ? ` request_id=${error.requestID}` : '';
  const status = error?.status ? ` status=${error.status}` : '';
  const hint = error instanceof Anthropic.AuthenticationError ? ' (check ANTHROPIC_API_KEY)'
    : /credit balance/i.test(error?.message || '') ? ' (Anthropic account is out of credits)'
      : error instanceof Anthropic.NotFoundError ? ` (check ANTHROPIC_MODEL=${MODEL})` : '';
  const msg = String(error?.message || error).replaceAll(env.ANTHROPIC_API_KEY || '\u0000', '[redacted]').slice(0, 500);
  console.error(`[ai] ${where} failed: ${error?.name || 'Error'}${status}${type ? ` type=${type}` : ''}${reqId}${hint}: ${msg}`);
}
