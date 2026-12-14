// Beta-readiness fixes: clear errors that never use up a grading, and accessibility markers in the served app.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';

let s;
before(async () => { s = await startServer(); });
after(async () => { await s.close(); });

test('a too-long response gets a clear, retryable message and does not use a grading', async () => {
  const u = await s.signup();
  const before = (await s.me(u.token)).usage.gradingsLeft;
  const r = await s.grade(u.token, { response: 'word '.repeat(8001) }); // 40,005 characters
  assert.equal(r.status, 400);
  assert.equal(r.json.code, 'too_long');
  assert.match(r.json.error, /over 40,000 characters/);
  assert.match(r.json.error, /didn't use up a grading/);
  assert.equal((await s.me(u.token)).usage.gradingsLeft, before);
});

test('an empty or near-empty response is rejected without using a grading', async () => {
  const u = await s.signup();
  const before = (await s.me(u.token)).usage.gradingsLeft;
  for (const response of ['', '   \n  ', 'too short']) {
    const r = await s.grade(u.token, { response });
    assert.equal(r.status, 400, JSON.stringify(response));
  }
  assert.equal((await s.me(u.token)).usage.gradingsLeft, before);
});

test('the served app keeps its accessibility and double-submit safeguards', async () => {
  const js = (await s.req('GET', '/js/app.js')).text;
  assert.match(js, /e\.key === 'Escape'/, 'dialogs close with Escape');
  assert.match(js, /setAttribute\('aria-labelledby'/, 'dialogs are named by their heading');
  assert.match(js, /class="form-err" role="alert"/, 'form errors are announced');
  assert.match(js, /id="editor" aria-label="Your response"/, 'the essay box is labelled');
  assert.match(js, /if \(submitting\) return;/, 'one grading per submit');
  assert.match(js, /aria-label="Delete this attempt"/);
  const css = (await s.req('GET', '/css/styles.css')).text;
  assert.match(css, /@media \(hover: none\) \{ \.hcard \.del \{ opacity: 1; \} \}/, 'delete is visible on touch screens');
});
