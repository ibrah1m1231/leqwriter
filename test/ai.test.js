// The Anthropic path with a fake SDK client (no network, no cost): success, malformed output, missing key,
// provider error mapping, the single overload retry, and that no key or provider detail reaches the client.
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import Anthropic from '@anthropic-ai/sdk';
import { startServer } from './helpers.js';
import { setAnthropicClientForTests, MODEL } from '../server/ai.js';

const FAKE_KEY = 'test-only-anthropic-key-0123456789';
let s;
let logs = [];
const realError = console.error, realWarn = console.warn;

before(async () => { s = await startServer(); });
after(async () => { await s.close(); });
afterEach(() => {
  setAnthropicClientForTests(null);
  delete process.env.ANTHROPIC_API_KEY;
  process.env.MOCK_AI = 'on';
  console.error = realError; console.warn = realWarn;
});

function useFake(...behaviors) {
  process.env.ANTHROPIC_API_KEY = FAKE_KEY;
  logs = [];
  console.error = (...a) => logs.push(a.join(' '));
  console.warn = (...a) => logs.push(a.join(' '));
  const calls = [];
  setAnthropicClientForTests({
    beta: {
      messages: {
        stream(params) {
          calls.push(params);
          const behave = behaviors[Math.min(calls.length - 1, behaviors.length - 1)];
          const handlers = [];
          return {
            on(ev, fn) { if (ev === 'text') handlers.push(fn); return this; },
            finalMessage: async () => behave((t) => handlers.forEach((h) => h(t))),
          };
        },
      },
    },
  });
  return calls;
}

const USAGE = { input_tokens: 1200, output_tokens: 800, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
const GOOD = {
  score: 9, maxScore: 9, performanceLevel: 'Strong', summary: 'You make a clear argument about the canals.',
  rubric: [
    { criterion: 'Thesis', earned: 1, possible: 1, explanation: 'Clear claim.' },
    { criterion: 'Evidence', earned: 1, possible: 2, explanation: 'Some evidence.' },
    { criterion: 'Analysis', earned: 1, possible: 3, explanation: 'Thin reasoning.' },
  ],
  strengths: ['Clear thesis'], improvements: ['Add contextualization'],
  annotations: [{ quote: 'canals and railroads connected farms to cities', type: 'evidence', comment: 'Good specific evidence.' }],
  revisedResponse: 'An upgraded essay.', revisionNotes: [{ change: 'Added context', why: 'Earns the context point' }],
};
const reply = (obj, extra = {}) => (emit) => {
  const text = typeof obj === 'string' ? obj : JSON.stringify(obj);
  emit(text.slice(0, 20)); emit(text.slice(20));
  return { content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: USAGE, model: MODEL, ...extra };
};
const apiError = (status, type, message) => () => { throw Anthropic.APIError.generate(status, { type: 'error', error: { type, message } }, message, new Headers({ 'request-id': 'req_test123' })); };
const ledger = async (userId) => (await s.db.query('SELECT * FROM usage_ledger WHERE user_id = $1 ORDER BY created_at', [userId])).rows;
const noLeak = (r) => {
  const body = r.text || JSON.stringify(r.json) || JSON.stringify(r);
  assert.ok(!body.includes(FAKE_KEY), 'key must not reach the client');
  assert.ok(!/credit balance|overloaded_error|invalid x-api-key|request_id|req_test123/i.test(body), `no provider detail in: ${body}`);
};

test('success: same grade contract, request built right, tokens and cost recorded, one grading used', async () => {
  const calls = useFake(reply(GOOD));
  const u = await s.signup();
  const g = await s.grade(u.token);
  assert.equal(g.status, 200);
  assert.ok(g.done, 'done message');
  const grade = g.done.attempt.grade;
  assert.equal(grade.score, 3, 'score is recomputed from the rubric');
  assert.equal(grade.maxScore, 6);
  for (const k of ['performanceLevel', 'summary', 'rubric', 'strengths', 'improvements', 'annotations', 'revisedResponse', 'revisionNotes']) assert.ok(k in grade, k);
  assert.equal(g.done.usage.freeLeft, 2);

  assert.equal(calls.length, 1);
  const p = calls[0];
  assert.equal(p.model, MODEL);
  assert.equal(p.max_tokens, 16000);
  assert.equal(p.output_config.format.type, 'json_schema');
  assert.match(p.system, /AP Reader/);
  assert.match(p.messages[0].content, /OFFICIAL RUBRIC/);

  const [row] = await ledger(u.id);
  assert.equal(row.status, 'ok');
  assert.equal(row.source, 'free');
  assert.equal(row.model, MODEL);
  assert.equal(row.input_tokens, 1200);
  assert.equal(row.output_tokens, 800);
  assert.ok(Math.abs(row.cost_usd - (1200 * 4 + 800 * 20) / 1e6) < 1e-9, `cost ${row.cost_usd}`);
});

test('malformed output (bad JSON, wrong shape, cut off): clean retryable error, no grading used, tokens still recorded', async () => {
  const u = await s.signup();
  const cases = [
    reply('{"score": 3, "rubric": ['),
    reply({ ...GOOD, revisedResponse: '' }),
    reply({ ...GOOD, rubric: [{ criterion: 'Thesis', earned: 'one', possible: 1, explanation: '' }] }),
    reply({ ...GOOD, rubric: [] }),
    reply(GOOD, { stop_reason: 'max_tokens' }),
  ];
  for (const c of cases) {
    useFake(c);
    const g = await s.grade(u.token);
    assert.equal(g.status, 200, 'stream opened');
    assert.ok(g.error, 'error message in stream');
    assert.equal(g.error.code, 'ai_malformed');
    assert.equal(g.error.retryable, true);
    assert.match(g.error.error, /incomplete result.*didn't use up a grading/);
    noLeak(g.error);
  }
  assert.equal((await s.me(u.token)).usage.gradingsLeft, 3, 'no allowance consumed');
  const rows = await ledger(u.id);
  assert.equal(rows.length, cases.length);
  assert.ok(rows.every((r) => r.status === 'failed' && r.output_tokens === 800), 'failed rows keep the real token cost');
});

test('missing ANTHROPIC_API_KEY: 503 "temporarily unavailable", logged server-side, nothing reserved, no fallback AI', async () => {
  delete process.env.ANTHROPIC_API_KEY;
  process.env.MOCK_AI = 'off';
  logs = [];
  console.error = (...a) => logs.push(a.join(' '));
  const u = await s.signup();
  const g = await s.grade(u.token);
  assert.equal(g.status, 503);
  assert.equal(g.json.code, 'ai_unavailable');
  assert.match(g.json.error, /temporarily unavailable/);
  const gen = await s.req('POST', '/api/generate', { token: u.token, body: { sectionId: 'leq', courseId: 'apush' } });
  assert.equal(gen.status, 503);
  assert.equal((await ledger(u.id)).length, 0, 'no reservation');
  assert.equal((await s.me(u.token)).usage.gradingsLeft, 3);
  assert.equal((await s.req('GET', '/api/config')).json.ai.mode, 'off');
  assert.ok(logs.some((l) => /ANTHROPIC_API_KEY is not set/.test(l)), 'missing key logged server-side');
  assert.ok(logs.every((l) => !/sk-|=[A-Za-z0-9]{20,}/.test(l)));
});

test('provider errors map to friendly messages; the real cause is logged server-side only', async () => {
  const u = await s.signup();
  const cases = [
    [apiError(429, 'rate_limit_error', 'Number of request tokens has exceeded your per-minute rate limit'), 'ai_busy', /busy/],
    [apiError(500, 'api_error', 'Internal server error'), 'ai_busy', /busy/],
    [apiError(401, 'authentication_error', 'invalid x-api-key'), 'ai_unavailable', /temporarily unavailable/],
    [apiError(400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API.'), 'ai_unavailable', /temporarily unavailable/],
    [apiError(404, 'not_found_error', 'model: claude-nope'), 'ai_unavailable', /temporarily unavailable/],
    [() => { throw new Anthropic.APIConnectionTimeoutError(); }, 'ai_busy', /busy/],
  ];
  for (const [behave, code, re] of cases) {
    useFake(behave);
    const g = await s.grade(u.token);
    assert.equal(g.error?.code, code, `expected ${code}`);
    assert.match(g.error.error, re);
    assert.match(g.error.error, /didn't use up a grading/);
    noLeak(g.error);
    assert.ok(logs.some((l) => l.startsWith('[ai] grade failed')), 'logged');
    assert.ok(logs.every((l) => !l.includes(FAKE_KEY)), 'key never logged');
  }
  assert.equal((await s.me(u.token)).usage.gradingsLeft, 3, 'failed gradings never count');

  useFake(apiError(400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API.'));
  await s.grade(u.token);
  assert.ok(logs.some((l) => /out of credits/.test(l) && /req_test123/.test(l)), 'operator hint + request id in the log');

  useFake(apiError(429, 'rate_limit_error', 'slow down'));
  const gen = await s.req('POST', '/api/generate', { token: u.token, body: { sectionId: 'leq', courseId: 'apush' } });
  assert.equal(gen.status, 503);
  assert.equal(gen.json.code, 'ai_busy');
  noLeak(gen);
});

test('overload (529) before any output is retried exactly once; mid-stream failures are never retried', async () => {
  const u = await s.signup();

  let calls = useFake(apiError(529, 'overloaded_error', 'Overloaded'), reply(GOOD));
  let g = await s.grade(u.token);
  assert.ok(g.done, 'second attempt succeeded');
  assert.equal(calls.length, 2);
  assert.equal(g.done.usage.freeLeft, 2, 'counted once');

  calls = useFake(apiError(529, 'overloaded_error', 'Overloaded'));
  g = await s.grade(u.token);
  assert.equal(calls.length, 2, 'one retry, no loop');
  assert.equal(g.error.code, 'ai_busy');

  calls = useFake((emit) => { emit('{"score": 1,'); throw Anthropic.APIError.generate(529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }, 'Overloaded', new Headers()); });
  g = await s.grade(u.token);
  assert.equal(calls.length, 1, 'output had started: no retry');
  assert.equal(g.error.code, 'ai_busy');

  calls = useFake(apiError(429, 'rate_limit_error', 'rate limited'));
  await s.grade(u.token);
  assert.equal(calls.length, 1, 'rate limits are not retried');

  assert.equal((await s.me(u.token)).usage.gradingsLeft, 2, 'only the one success counted');
});

test('grading still requires auth and still enforces the plan limit with the real AI path', async () => {
  useFake(reply(GOOD));
  assert.equal((await s.grade(null)).status, 401);
  const u = await s.signup();
  for (let i = 0; i < 3; i++) assert.ok((await s.grade(u.token)).done);
  const blocked = await s.grade(u.token);
  assert.equal(blocked.status, 402);
  const cfg = await s.req('GET', '/api/config');
  assert.equal(cfg.json.ai.mode, 'server');
  assert.ok(!cfg.text.includes(FAKE_KEY));
});
