import Anthropic from '@anthropic-ai/sdk';
import { resolveSpec } from '../public/js/data.js';
import { PROMPT_SCHEMA, GRADE_SCHEMA, buildGenerateMessages, buildGradeMessages, normalizePrompt, normalizeGrade } from '../public/js/prompts.js';
import { mockPrompt, mockGrade } from './mock.js';

const MODEL = process.env.AI_MODEL || 'claude-opus-5-5';
const GEN_EFFORT = process.env.AI_GENERATE_EFFORT || 'low';
const GRADE_EFFORT = process.env.AI_GRADE_EFFORT || 'medium';
const USE_FALLBACKS = process.env.AI_FALLBACKS !== 'off';

export const aiConfigured = Boolean(process.env.ANTHROPIC_API_KEY);
// All AI runs on the server so plan limits can be enforced and costs tracked.
// MOCK_AI=on (without a key) gives zero-cost placeholder prompts/grades for local development and tests.
export const mockMode = !aiConfigured && process.env.MOCK_AI === 'on';

const client = aiConfigured ? new Anthropic() : null;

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

function extractJson(message) {
  const fail = (msg, status) => Object.assign(new Error(msg), { status, usage: message.usage, model: message.model });
  if (message.stop_reason === 'refusal') throw fail('The AI declined to process this request. Try rephrasing your topic or response.', 422);
  if (message.stop_reason === 'max_tokens') throw fail('The AI response was cut off. Please try again.', 502);
  const text = message.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  try { return JSON.parse(text); } catch (e) { e.usage = message.usage; e.model = message.model; throw e; }
}

function notConfigured() {
  return Object.assign(new Error('AI grading is not configured on this server yet.'), { status: 503 });
}

/** Resolves { prompt, usage, model }. usage = Anthropic usage object (input_tokens, output_tokens, cache_*). */
export async function generatePrompt(opts) {
  if (mockMode) return mockPrompt(opts);
  if (!client) throw notConfigured();
  const { system, user } = buildGenerateMessages(opts);
  const stream = client.beta.messages.stream(
    requestParams({ system, user, schema: PROMPT_SCHEMA, effort: GEN_EFFORT, maxTokens: 32000 }),
  );
  const message = await stream.finalMessage();
  const prompt = normalizePrompt(extractJson(message), resolveSpec(opts.sectionId, opts.courseId, opts.variantId).points);
  return { prompt, usage: message.usage, model: message.model || MODEL };
}

/**
 * Streams grading. Calls onDelta(textChunk) as JSON text is produced, resolves with { grade, usage, model }.
 */
export async function gradeResponse(opts, onDelta, signal) {
  if (mockMode) return mockGrade(opts, onDelta);
  if (!client) throw notConfigured();
  const { system, user } = buildGradeMessages(opts);
  const stream = client.beta.messages.stream(
    requestParams({ system, user, schema: GRADE_SCHEMA, effort: GRADE_EFFORT, maxTokens: 48000 }),
    { signal },
  );
  stream.on('text', (t) => onDelta(t));
  const message = await stream.finalMessage();
  let grade;
  try { grade = normalizeGrade(extractJson(message)); } catch (e) { e.usage ??= message.usage; e.model ??= message.model; throw e; }
  return { grade, usage: message.usage, model: message.model || MODEL };
}

export function describeAiError(error) {
  if (error instanceof Anthropic.AuthenticationError) return { status: 500, message: 'The server\'s ANTHROPIC_API_KEY is invalid.' };
  if (error instanceof Anthropic.RateLimitError) return { status: 429, message: 'The AI is busy right now (rate limited). Wait a moment and try again.' };
  if (error instanceof Anthropic.BadRequestError) return { status: 400, message: `AI request error: ${error.message}` };
  if (error instanceof Anthropic.APIError) return { status: 502, message: `AI service error (${error.status ?? 'network'}). Please try again.` };
  if (error instanceof SyntaxError) return { status: 502, message: 'The AI returned malformed output. Please try again.' };
  return { status: error.status || 500, message: error.message || 'Unexpected error' };
}

export const aiInfo = { mode: aiConfigured ? 'server' : mockMode ? 'mock' : 'off', model: aiConfigured ? MODEL : null, mock: mockMode, configured: aiConfigured };
