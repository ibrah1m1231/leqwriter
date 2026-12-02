import Anthropic from '@anthropic-ai/sdk';
import { resolveSpec } from '../public/js/data.js';
import { PROMPT_SCHEMA, GRADE_SCHEMA, buildGenerateMessages, buildGradeMessages, normalizePrompt, normalizeGrade } from '../public/js/prompts.js';
import { mockPrompt, mockGrade } from './mock.js';

const MODEL = process.env.AI_MODEL || 'claude-opus-5-5';
const GEN_EFFORT = process.env.AI_GENERATE_EFFORT || 'low';
const GRADE_EFFORT = process.env.AI_GRADE_EFFORT || 'medium';
const USE_FALLBACKS = process.env.AI_FALLBACKS !== 'off';

export const aiConfigured = Boolean(process.env.ANTHROPIC_API_KEY);
// Without a key the AI runs in each visitor's browser via Pollinations, free with no key or login (see public/js/ai-browser.js).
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
  if (message.stop_reason === 'refusal') {
    const err = new Error('The AI declined to process this request. Try rephrasing your topic or response.');
    err.status = 422;
    throw err;
  }
  if (message.stop_reason === 'max_tokens') {
    const err = new Error('The AI response was cut off. Please try again.');
    err.status = 502;
    throw err;
  }
  const text = message.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  return JSON.parse(text);
}

export async function generatePrompt(opts) {
  if (mockMode) return mockPrompt(opts);
  const { system, user } = buildGenerateMessages(opts);
  const stream = client.beta.messages.stream(
    requestParams({ system, user, schema: PROMPT_SCHEMA, effort: GEN_EFFORT, maxTokens: 32000 }),
  );
  const message = await stream.finalMessage();
  return normalizePrompt(extractJson(message), resolveSpec(opts.sectionId, opts.courseId, opts.variantId).points);
}

/**
 * Streams grading. Calls onDelta(textChunk) as JSON text is produced, resolves with the parsed grade.
 */
export async function gradeResponse(opts, onDelta, signal) {
  if (mockMode) return mockGrade(opts, onDelta);
  const { system, user } = buildGradeMessages(opts);
  const stream = client.beta.messages.stream(
    requestParams({ system, user, schema: GRADE_SCHEMA, effort: GRADE_EFFORT, maxTokens: 48000 }),
    { signal },
  );
  stream.on('text', (t) => onDelta(t));
  const message = await stream.finalMessage();
  return normalizeGrade(extractJson(message));
}

export function describeAiError(error) {
  if (error instanceof Anthropic.AuthenticationError) return { status: 500, message: 'The server\'s ANTHROPIC_API_KEY is invalid.' };
  if (error instanceof Anthropic.RateLimitError) return { status: 429, message: 'The AI is busy right now (rate limited). Wait a moment and try again.' };
  if (error instanceof Anthropic.BadRequestError) return { status: 400, message: `AI request error: ${error.message}` };
  if (error instanceof Anthropic.APIError) return { status: 502, message: `AI service error (${error.status ?? 'network'}). Please try again.` };
  if (error instanceof SyntaxError) return { status: 502, message: 'The AI returned malformed output. Please try again.' };
  return { status: error.status || 500, message: error.message || 'Unexpected error' };
}

export const aiInfo = { mode: aiConfigured ? 'server' : mockMode ? 'mock' : 'browser', model: aiConfigured ? MODEL : null, mock: mockMode, configured: aiConfigured };
