// Cost protection: blank, too-short, filler and duplicate submissions never reach the AI and never use a
// grading. A fake SDK client counts every AI call (no network, no cost).
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, config } from './helpers.js';
import { setAnthropicClientForTests, MODEL } from '../server/ai.js';
import { checkResponse, submissionFingerprint } from '../server/submission.js';
import { getSection } from '../public/js/data.js';
import { createDb } from '../server/db.js';
import { migrate } from '../server/migrate.js';
import { createApp } from '../server/app.js';

let s;
before(async () => { s = await startServer(); });
after(async () => { await s.close(); });
afterEach(() => { setAnthropicClientForTests(null); delete process.env.ANTHROPIC_API_KEY; process.env.MOCK_AI = 'on'; });

const GOOD = {
  score: 4, maxScore: 6, performanceLevel: 'Proficient', summary: 'Clear claim, thin context.',
  rubric: [{ criterion: 'Thesis', earned: 1, possible: 1, explanation: 'Clear claim.' }],
  strengths: ['Clear thesis'], improvements: ['Add context'], annotations: [],
  revisedResponse: 'An upgraded essay.', revisionNotes: [{ change: 'Added context', why: 'Earns the point' }],
};

/** Fake Anthropic client. Returns the list of calls; `delayMs` keeps a grading "in flight" for concurrency tests. */
function useFake({ delayMs = 0 } = {}) {
  process.env.ANTHROPIC_API_KEY = 'test-only-anthropic-key-0123456789';
  const calls = [];
  setAnthropicClientForTests({
    beta: {
      messages: {
        stream(params) {
          calls.push(params);
          const handlers = [];
          return {
            on(ev, fn) { if (ev === 'text') handlers.push(fn); return this; },
            finalMessage: async () => {
              if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
              const text = JSON.stringify(GOOD);
              handlers.forEach((h) => h(text));
              return { content: [{ type: 'text', text }], stop_reason: 'end_turn', model: MODEL,
                usage: { input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } };
            },
          };
        },
      },
    },
  });
  return calls;
}

const left = async (u) => (await s.me(u.token)).usage.gradingsLeft;
const ledgerCount = async (u) => (await s.db.query("SELECT count(*)::int AS n FROM usage_ledger WHERE user_id = $1 AND kind = 'grade'", [u.id])).rows[0].n;
const PROMPT = { title: 'Test prompt', prompt: 'Evaluate the extent to which the Market Revolution changed the U.S. economy, 1800-1848.' };
const post = (u, response, extra = {}) => s.req('POST', '/api/grade', {
  token: u.token, body: { sectionId: 'leq', courseId: 'apush', unitId: 'any', prompt: PROMPT, response, mode: 'normal', timed: false, ...extra },
});

const ESSAY = 'The Market Revolution changed the economy a lot because canals and railroads connected farmers in the West to cities in the East. '
  + 'Before 1800 most families made what they needed, but after the Erie Canal opened in 1825 shipping got much cheaper. '
  + 'Factories in Lowell hired young women, which was new. So the economy became more national and more about money and wages.';

// ---------- the heuristic itself ----------

const history = getSection('leq');
const REJECT = {
  empty: ['', '   ', '\n\n\t  \n'],
  too_short: ['idk', 'too short', 'the war', 'a a a a a', 'I dont know lol'],
  not_an_answer: [
    'a'.repeat(400),
    'aaaaaaaaaa bbbbbbbbbb cccccccccc dddddddddd eeeeeeeeee',
    '.'.repeat(80) + ' words here now ok',
    'test test test test test test test test',
    'asdf asdf asdf asdf asdf asdf asdf asdf asdf asdf',
    'essay '.repeat(200),
    'blah blah blah '.repeat(30),
    'sdfkjh qwrtpz xcvbnm lkjhgf zxcvb mnbvc qwrtp sdfgh jklmn plkjh trwqz bnmvc dfghj',
    'lorem ipsum '.repeat(5) + 'qwrt zxcv bnmk sdfg hjkl ' .repeat(8),
  ],
};
const MUST_PASS = [
  // weak but real history answers: short, misspelled, no punctuation, all caps, list-like, repetitive
  'The market revolution changed the economy because of canals.',
  'i think it changed alot because of the erie canal and railrods and factorys in lowell and people got jobs',
  'THE MARKET REVOLUTION MADE THE ECONOMY BIGGER BECAUSE OF CANALS AND FACTORIES',
  'a) Andrew Jackson b) the Indian Removal Act forced the Cherokee west c) it led to the Trail of Tears in 1838',
  'FDR, NAACP, CCC, WPA, TVA. The New Deal created programs like the CCC and WPA to give people jobs.',
  'Erie Canal 1825. Lowell mills. Telegraph 1844. Cotton gin 1793. These all made the economy more connected.',
  `${ESSAY} ${ESSAY}`, // the same paragraph pasted twice is still a real attempt
  'The economy changed. The economy changed because of canals. The economy changed because of railroads. The economy changed because of factories. The economy changed a lot.',
  'Strengths: transcontinental railroads, Schwarzschild, rhythm, strengths, twelfths, crypts. These words have long consonant clusters but the sentence is real.',
];

test('checkResponse rejects blank, too-short and filler answers with the right code', () => {
  for (const [code, list] of Object.entries(REJECT)) {
    for (const text of list) {
      const r = checkResponse(text, history);
      assert.ok(r, `should reject (${code}): ${JSON.stringify(text.slice(0, 60))}`);
      assert.equal(r.code, code, `${JSON.stringify(text.slice(0, 60))} → ${r.code} (${r.reason})`);
      assert.match(r.error, /didn't use up a grading/);
    }
  }
});

test('checkResponse lets weak but real answers through, including math and code answers', () => {
  for (const text of MUST_PASS) assert.equal(checkResponse(text, history), null, `must pass: ${text.slice(0, 60)}`);
  const math = "f'(x) = 3x^2 - 4x + 1, so f'(2) = 12 - 8 + 1 = 5 > 0, therefore f is increasing at x = 2. dy/dx = 5";
  assert.equal(checkResponse(math, getSection('math')), null, 'calculus answer');
  const code = 'public int countEvens(int[] arr) { int c = 0; for (int i = 0; i < arr.length; i++) { if (arr[i] % 2 == 0) c++; } return c; }';
  assert.equal(checkResponse(code, getSection('csa')), null, 'Java answer');
  const stats = 'mean = 12.4, sd = 3.1, n = 40. z = (15 - 12.4) / 3.1 = 0.84, p = 0.20 > 0.05 so we fail to reject H0.';
  assert.equal(checkResponse(stats, getSection('math')), null, 'stats answer');
});

test('fingerprint ignores whitespace and case, but not the question', () => {
  const base = { sectionId: 'leq', courseId: 'apush', prompt: PROMPT, response: ESSAY };
  const fp = submissionFingerprint('u1', base);
  assert.equal(submissionFingerprint('u1', { ...base, response: `  ${ESSAY.toUpperCase().replace(/ /g, '   ')}\n` }), fp);
  assert.notEqual(submissionFingerprint('u1', { ...base, prompt: { prompt: 'A different question' } }), fp);
  assert.notEqual(submissionFingerprint('u2', base), fp);
  assert.notEqual(submissionFingerprint('u1', { ...base, response: `${ESSAY} One more sentence.` }), fp);
});

// ---------- end to end: no AI call, no grading used ----------

test('blank, whitespace, too-short and gibberish submissions make no AI call and use no grading', async () => {
  const calls = useFake();
  const u = await s.signup();
  const before = await left(u);
  const cases = [['', 'empty'], ['   \n\t ', 'empty'], ['too short', 'too_short'], ['test test test test test test', 'not_an_answer'],
    ['sdfkjh qwrtpz xcvbnm lkjhgf zxcvb mnbvc qwrtp sdfgh jklmn plkjh trwqz bnmvc dfghj', 'not_an_answer'], ['a'.repeat(500), 'not_an_answer']];
  for (const [response, code] of cases) {
    const r = await post(u, response);
    assert.equal(r.status, 400, JSON.stringify(response.slice(0, 30)));
    assert.equal(r.json.code, code);
  }
  assert.equal(calls.length, 0, 'no AI call');
  assert.equal(await left(u), before, 'no grading used');
  assert.equal(await ledgerCount(u), 0, 'nothing reserved');
});

test('resubmitting the same answer to the same question returns the earlier result instead of a new paid grading', async () => {
  const calls = useFake();
  const u = await s.signup();
  const first = await s.grade(u.token, { response: ESSAY });
  assert.ok(first.done?.attempt?.id, 'first grading succeeded');
  assert.equal(calls.length, 1);
  const afterFirst = await left(u);

  for (const response of [ESSAY, `  ${ESSAY}  `, ESSAY.toUpperCase(), ESSAY.replace(/ /g, '  ')]) {
    const r = await post(u, response);
    assert.equal(r.status, 409);
    assert.equal(r.json.code, 'duplicate');
    assert.equal(r.json.attemptId, first.done.attempt.id, 'points at the earlier result');
    assert.match(r.json.error, /already graded this exact answer/);
  }
  assert.equal(calls.length, 1, 'no extra AI call');
  assert.equal(await left(u), afterFirst, 'no extra grading used');

  // Changing the answer, or answering a different question, is a new grading.
  assert.equal((await s.grade(u.token, { response: `${ESSAY} I also think the telegraph mattered.` })).status, 200);
  assert.equal((await post(u, ESSAY, { prompt: { prompt: 'Compare the economies of the North and South, 1820-1860.' } })).status, 200);
  assert.equal(calls.length, 3);
});

test('after the earlier result is deleted, the same answer can be graded again (and counts)', async () => {
  const calls = useFake();
  const u = await s.signup();
  const first = await s.grade(u.token, { response: ESSAY });
  await s.req('DELETE', `/api/attempts/${first.done.attempt.id}`, { token: u.token });
  const before = await left(u);
  const again = await s.grade(u.token, { response: ESSAY });
  assert.equal(again.status, 200);
  assert.ok(again.done?.attempt?.id);
  assert.equal(calls.length, 2);
  assert.equal(await left(u), before - 1);
});

test('two identical submits at the same moment (double click, two tabs) make one AI call and use one grading', async () => {
  const calls = useFake({ delayMs: 300 });
  const u = await s.signup();
  const before = await left(u);
  const [a, b] = await Promise.all([post(u, ESSAY), post(u, ESSAY)]);
  const statuses = [a.status, b.status].sort();
  assert.deepEqual(statuses, [200, 409], 'one grades, one is turned away');
  const rejected = a.status === 409 ? a : b;
  assert.equal(rejected.json.code, 'duplicate_in_progress');
  assert.match(rejected.json.error, /already grading this exact answer/);
  assert.equal(calls.length, 1, 'one AI call');
  assert.equal(await left(u), before - 1, 'one grading used');
});

test('a user with no gradings left gets the earlier result for a duplicate, and the paywall for anything new', async () => {
  const calls = useFake();
  const u = await s.signup();
  let last;
  for (let i = 0; i < config.freeGradings; i++) last = await s.grade(u.token, { response: `${ESSAY} Attempt ${i + 1}.` });
  assert.equal(await left(u), 0);
  const dup = await post(u, `${ESSAY} Attempt ${config.freeGradings}.`);
  assert.equal(dup.status, 409);
  assert.equal(dup.json.attemptId, last.done.attempt.id);
  const fresh = await post(u, `${ESSAY} Something new.`);
  assert.equal(fresh.status, 402, 'paywall still enforced server-side');
  assert.equal(fresh.json.code, 'free_limit');
  assert.equal(calls.length, config.freeGradings, 'no AI call beyond the allowance');
});

test('bonus credits are not spent on rejected or duplicate submissions', async () => {
  const calls = useFake();
  const u = await s.signup();
  await s.db.query('UPDATE users SET bonus_credits = 3 WHERE id = $1', [u.id]);
  for (let i = 0; i < config.freeGradings; i++) await s.grade(u.token, { response: `${ESSAY} Free ${i}.` });
  const first = await s.grade(u.token, { response: `${ESSAY} Bonus one.` });
  assert.equal(first.status, 200);
  const bonus = async () => (await s.db.query('SELECT bonus_credits FROM users WHERE id = $1', [u.id])).rows[0].bonus_credits;
  assert.equal(await bonus(), 2);
  assert.equal((await post(u, '')).status, 400);
  assert.equal((await post(u, 'blah blah blah blah blah blah')).status, 400);
  assert.equal((await post(u, `${ESSAY} Bonus one.`)).status, 409);
  assert.equal(await bonus(), 2, 'no bonus credit spent');
  assert.equal(calls.length, config.freeGradings + 1);
});

test('the hourly grading rate limit applies to every grading request, including rejected ones', async () => {
  const db = await createDb({ memory: true });
  await migrate(db);
  const app = createApp({ db, jwtSecret: 'rl-test-secret', limits: { auth: 1000, register: 1000, grade: 3, generate: 1000, forgot: 1000 } });
  const server = await new Promise((r) => { const x = app.listen(0, () => r(x)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const reg = await (await fetch(`${base}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Rate', email: 'rate-limit@example.com', password: 'correct-horse-battery' }) })).json();
    const hit = (response) => fetch(`${base}/api/grade`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${reg.token}` },
      body: JSON.stringify({ sectionId: 'leq', courseId: 'apush', unitId: 'any', prompt: PROMPT, response, mode: 'normal', timed: false }) });
    const statuses = [];
    for (let i = 0; i < 4; i++) statuses.push((await hit('')).status);
    assert.deepEqual(statuses, [400, 400, 400, 429], 'spam submissions still count toward the hourly limit');
  } finally {
    await new Promise((r) => server.close(r));
    await db.close();
  }
});

test('note-style answers with few small words still pass', () => {
  const notes = 'a) Erie Canal 1825 cheaper shipping Buffalo NYC b) Lowell mills young women wage labor boarding houses c) national market cotton South textiles North railroads telegraph Morse 1844 commercial farming Midwest wheat corn McCormick reaper steel plow John Deere';
  assert.equal(checkResponse(notes, history), null);
});

test('known limitation (by design): short vowel-heavy mashing can get through; longer mashing is caught', () => {
  const mash = 'aksjd qowie zmxnc bvhfj eiruty alskdj qpwoei zmxncb alsk dowi zmnx qpwo alsk eiru tyal sjdh fgqw poei ruty zmxn bvcx lkjh gfds aqwe rtyu iopl kjhg fdsa zxcv bnmq wert yuio';
  // Under 40 words this passes: we'd rather grade some junk than turn away a real (if odd) answer.
  // It still uses up one of the student's own gradings, so the cost stays inside their plan limits.
  assert.equal(checkResponse(mash, history), null);
  assert.equal(checkResponse(`${mash} ${mash}`, history)?.code, 'not_an_answer', '60+ words of it is caught');
});

