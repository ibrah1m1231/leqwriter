// Cheap, local checks that run BEFORE a grading is reserved or the AI is called, so blank, spam and
// duplicate submissions never cost money or use up a student's grading.
//
// Design rule: a false "this isn't an answer" on a real (even very weak) attempt is much worse than
// letting some junk through, so every threshold is deliberately loose. Anything borderline passes.
// The thresholds and the reasoning for each are in the vault ("17 - Cost Protection") and in the tests
// (test/submission.test.js), which include weak-but-real answers that must pass.
import crypto from 'node:crypto';

export const LIMITS = Object.freeze({
  minWords: 5,               // fewer words than this → "write a bit more" (unchanged from before)
  minLetters: 15,            // fewer letters/digits than this in total → too short (catches "a a a a a")
  charRunLength: 6,          // a run of the same character this long ("aaaaaa", "!!!!!!") counts as filler
  maxCharRunShare: 0.5,      // more than half of the non-space characters in such runs → filler
  tinyUniqueWords: 2,        // 5–29 words using 2 or fewer distinct words → repeated filler ("test test test …")
  diversityMinWords: 30,     // from this many words on, look at the share of distinct words…
  minDiversity: 0.12,        // …and flag below 12% (real essays, even weak ones, are ~35–70%)
  // Prose-only checks (history, English, social science). Skipped for math/science/CS, whose answers are
  // full of symbols, variable names and code that would look like nonsense to these rules.
  proseMinWords: 12,
  minPlausibleShare: 0.4,    // under 40% of alphabetic words look like words (have a vowel, no 5+ consonant run)
  minFunctionWordShare: 0.01, // under 1% common English words ("the", "and", "of", …) over 40+ words
  functionWordMinWords: 40,
  duplicateMinutes: 24 * 60, // the same answer to the same question within 24 h returns the earlier result
});

const PROSE_CATEGORIES = new Set(['history', 'english', 'social']);
const FUNCTION_WORDS = new Set(('the a an and or but of to in on at by for with from as is are was were be been being it its this that these those '
  + 'he she they them their his her we our you your i not no so because which who whom what when where why how than then there '
  + 'if also more most can could would should will may might do does did has have had into over after before during while').split(' '));

const NOT_COUNTED = " This didn't use up a grading.";

/**
 * @param {string} response
 * @param {{ category?: string }} section  from getSection(); decides whether the prose checks apply
 * @returns {null | { code: string, error: string, reason: string }}  null = OK to grade
 */
export function checkResponse(response, section = {}) {
  const text = String(response ?? '');
  const trimmed = text.trim();
  if (!trimmed) return reject('empty', 'Your answer is empty. Write your response, then submit.', 'blank');

  // Filler made of long runs of one character: "aaaaaaaaaaaa", "..........", "!!!!!!!!!".
  const nonSpace = trimmed.replace(/\s+/g, '');
  const runChars = (nonSpace.match(new RegExp(`(.)\\1{${LIMITS.charRunLength - 1},}`, 'gu')) || []).reduce((n, r) => n + r.length, 0);
  if (runChars / nonSpace.length > LIMITS.maxCharRunShare) return notAnAnswer(`char_runs=${(runChars / nonSpace.length).toFixed(2)}`);

  const words = trimmed.match(/[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu) || [];
  const letters = (trimmed.match(/[\p{L}\p{N}]/gu) || []).length;
  if (words.length < LIMITS.minWords || letters < LIMITS.minLetters) {
    return reject('too_short', 'Write a bit more before submitting.', `words=${words.length} letters=${letters}`);
  }

  // The same word or two over and over: "test test test test test", "asdf asdf asdf …".
  const lower = words.map((w) => w.toLowerCase());
  const unique = new Set(lower).size;
  if (lower.length < LIMITS.diversityMinWords && unique <= LIMITS.tinyUniqueWords) return notAnAnswer(`unique=${unique}/${lower.length}`);
  if (lower.length >= LIMITS.diversityMinWords && unique / lower.length < LIMITS.minDiversity) {
    return notAnAnswer(`diversity=${(unique / lower.length).toFixed(2)}`);
  }

  if (PROSE_CATEGORIES.has(section.category) && lower.length >= LIMITS.proseMinWords) {
    // Keyboard mashing: most "words" have no vowel or long consonant clusters ("sdfkjh qwrtz xcvbnm").
    const alpha = lower.filter((w) => /^[a-z'’-]+$/.test(w) && w.length > 1);
    if (alpha.length >= LIMITS.proseMinWords) {
      const plausible = alpha.filter((w) => /[aeiouy]/.test(w) && !/[bcdfghjklmnpqrstvwxz]{5,}/.test(w)).length;
      if (plausible / alpha.length < LIMITS.minPlausibleShare) return notAnAnswer(`plausible=${(plausible / alpha.length).toFixed(2)}`);
    }
    // Real English prose is full of short function words; random strings and word salad from mashing aren't.
    if (lower.length >= LIMITS.functionWordMinWords) {
      const fn = lower.filter((w) => FUNCTION_WORDS.has(w)).length;
      if (fn / lower.length < LIMITS.minFunctionWordShare) return notAnAnswer(`function_words=${(fn / lower.length).toFixed(3)}`);
    }
  }
  return null;
}

function reject(code, error, reason) {
  return { code, error: error + NOT_COUNTED, reason };
}
function notAnAnswer(reason) {
  return reject('not_an_answer', "This doesn't look like an answer to the question yet. Write your response in sentences, then submit.", reason);
}

/** Identifies "the same answer to the same question": whitespace and case don't matter. Never stored in plain text. */
export function submissionFingerprint(userId, { sectionId, courseId, variantId, prompt, response }) {
  const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  return crypto.createHash('sha256')
    .update([userId, sectionId, courseId, variantId || '', norm(prompt?.prompt), norm(response)].join('\u0000'))
    .digest('hex');
}
