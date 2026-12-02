// Prompt builders + output schemas, shared by the browser (free Pollinations mode) and the server (API-key mode).
import { COURSES, getSection, resolveSpec } from './data.js';

// ---------------------------------------------------------------------------
// JSON schemas for structured outputs
// ---------------------------------------------------------------------------
export const PROMPT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['sourceType', 'sourceLabel', 'title', 'directions', 'prompt', 'parts', 'stimulus', 'maxPoints', 'scoringGuidelines', 'guidedHints'],
  properties: {
    sourceType: { type: 'string', enum: ['past_exam', 'ai_generated'] },
    sourceLabel: { type: 'string', description: 'e.g. "2019 AP U.S. History Exam, LEQ 2" or "Original prompt in the style of the AP exam"' },
    title: { type: 'string', description: 'Short 3-8 word title for this prompt' },
    directions: { type: 'string', description: 'Exam-style directions shown above the prompt' },
    prompt: { type: 'string', description: 'The main question/prompt text' },
    parts: {
      type: 'array',
      description: 'Lettered sub-questions (A, B, C...). Empty array for single-prompt essays.',
      items: {
        type: 'object', additionalProperties: false, required: ['label', 'text'],
        properties: { label: { type: 'string' }, text: { type: 'string' } },
      },
    },
    stimulus: {
      type: 'array',
      description: 'Documents, sources, passages, articles, scenarios, data tables or code. Empty if no stimulus.',
      items: {
        type: 'object', additionalProperties: false,
        required: ['kind', 'label', 'title', 'attribution', 'content', 'table'],
        properties: {
          kind: { type: 'string', enum: ['document', 'source', 'article', 'passage', 'poem', 'scenario', 'data', 'image_description', 'code'] },
          label: { type: 'string', description: 'e.g. "Document 1", "Source A", "Passage"' },
          title: { type: 'string' },
          attribution: { type: 'string', description: 'Author, date, origin. Empty string if not applicable.' },
          content: { type: 'string', description: 'Full text of the stimulus. Use \\n for line breaks (poems keep line breaks).' },
          table: {
            anyOf: [
              {
                type: 'object', additionalProperties: false, required: ['headers', 'rows', 'caption'],
                properties: {
                  caption: { type: 'string' },
                  headers: { type: 'array', items: { type: 'string' } },
                  rows: { type: 'array', items: { type: 'array', items: { type: 'string' } } },
                },
              },
              { type: 'null' },
            ],
          },
        },
      },
    },
    maxPoints: { type: 'integer' },
    scoringGuidelines: { type: 'string', description: 'Detailed point-by-point scoring guidelines for THIS prompt, in the official AP format, including acceptable answers.' },
    guidedHints: { type: 'array', items: { type: 'string' }, description: '3-5 prompt-specific hints for guided mode: what to think about, useful evidence areas. Do not write the answer.' },
  },
};

export const GRADE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['score', 'maxScore', 'performanceLevel', 'summary', 'rubric', 'strengths', 'improvements', 'annotations', 'revisedResponse', 'revisionNotes'],
  properties: {
    score: { type: 'integer' },
    maxScore: { type: 'integer' },
    performanceLevel: { type: 'string', description: 'One of: Exemplary, Strong, Proficient, Developing, Beginning' },
    summary: { type: 'string', description: '2-4 sentence overall feedback addressed to the student ("you").' },
    rubric: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['criterion', 'earned', 'possible', 'explanation'],
        properties: {
          criterion: { type: 'string' },
          earned: { type: 'integer' },
          possible: { type: 'integer' },
          explanation: { type: 'string', description: 'Why the point was or was not earned, referencing the student\'s words.' },
        },
      },
    },
    strengths: { type: 'array', items: { type: 'string' } },
    improvements: { type: 'array', items: { type: 'string' } },
    annotations: {
      type: 'array',
      description: '5-12 annotations on the ORIGINAL response.',
      items: {
        type: 'object', additionalProperties: false, required: ['quote', 'type', 'comment'],
        properties: {
          quote: { type: 'string', description: 'An EXACT, verbatim substring copied from the student response (5-40 words). Must match character-for-character.' },
          type: { type: 'string', enum: ['thesis', 'evidence', 'analysis', 'context', 'strength', 'weakness', 'error'] },
          comment: { type: 'string' },
        },
      },
    },
    revisedResponse: { type: 'string', description: 'The upgraded version of the student\'s response.' },
    revisionNotes: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['change', 'why'],
        properties: { change: { type: 'string' }, why: { type: 'string' } },
      },
    },
  },
};

// ---------------------------------------------------------------------------
// Prompt construction
// ---------------------------------------------------------------------------
const STIMULUS_GUIDE = {
  none: 'No stimulus. Return an empty stimulus array.',
  documents: 'Provide exactly 7 documents (label "Document 1".."Document 7") of varied types and perspectives. Prefer real, well-known historical primary sources quoted or closely excerpted with accurate attribution; mark excerpts as "(adapted)" in attribution where you paraphrase. Never invent quotes and attribute them to real people — if you are not confident of the exact wording, paraphrase and mark it adapted, or use a plausible anonymous/generic source (e.g. "Petition from textile workers, 1840s").',
  optional: 'Include a stimulus only if this variant calls for one (follow the variant). For data, include a table.',
  article: 'Provide ONE stimulus of kind "article": a ~350-500 word summary of a psychology research study in the official AAQ format with headings: Introduction, Participants, Method, Results (with specific statistics such as means, SDs, correlation coefficients or p-values), and Discussion. It may summarize a real published study (cite it accurately) or a realistic fictional one.',
  sources: 'Provide the source set: for an EBQ, 3 sources (Source A, B, C) each summarizing a research study with participants, method and results; for a Synthesis essay, 6 sources (Source A–F) with at least one visual/data source as a table, each 150-250 words with attribution.',
  scenario: 'Provide one stimulus of kind "scenario" (a realistic news-style scenario or a non-required Supreme Court case summary, or country comparison) that the parts refer to.',
  data: 'Provide one stimulus of kind "data" containing a table (realistic, clearly labelled data with a caption and source line).',
  passage: 'Provide one stimulus: the full text passage (speech/essay excerpt for Lang ~500-700 words; poem with original line breaks; or prose fiction excerpt ~500-700 words). Use public-domain texts verbatim when you choose a real one; do not reproduce copyrighted text beyond what is clearly in the public domain — otherwise write an original passage.',
  code: 'Provide one stimulus of kind "code" containing the Java class/method headers, documentation comments and any helper methods the student needs. The parts are (a) and (b) method/class implementations.',
};

function sectionSpecificGuide(section, courseId, spec) {
  const map = {
    leq: 'A single LEQ prompt using the historical reasoning skill of comparison, causation, or continuity and change. Format like "Evaluate the extent to which…" with a date range. parts = [].',
    dbq: 'A single DBQ prompt ("Evaluate the extent to which…" / "Evaluate the relative importance of…") with a date range. parts = [].',
    saq: 'An SAQ with parts a, b, c (labels "a", "b", "c"). Task verbs: identify, describe, explain.',
    aaq: 'An AAQ with parts A–F exactly matching the official AAQ tasks: (A) identify the research method, (B) state the operational definition of a named variable, (C) describe what the data indicate about a named statistic/result, (D) identify at least one ethical guideline applied, (E) explain the extent to which the findings may or may not be generalizable using specific evidence, (F) explain how at least one finding supports or refutes the hypothesis. maxPoints 7.',
    ebq: 'An EBQ: a prompt asking students to make a claim about a psychological question, with parts A (propose a specific and defensible claim), B (i: evidence from one source, ii: explain using a psychological concept), C (i: evidence from a different source, ii: explain using a psychological concept). maxPoints 7.',
    'gov-arg': courseId === 'compgov'
      ? 'An AP Comparative Government argument essay prompt: develop an argument about a course concept, using evidence from two of the six course countries (China, Iran, Mexico, Nigeria, Russia, UK). parts = [].'
      : 'An AP Gov argument essay prompt: "Develop an argument that explains…" listing 3 required foundational documents (e.g., Brutus No. 1, Federalist No. 10/51/70/78, Letter from Birmingham Jail, the Declaration of Independence, Articles of Confederation, U.S. Constitution, First Amendment) to choose from. Include the standard bullet instructions in directions. parts = [].',
    'gov-concept': 'Concept Application / Conceptual Analysis question with a scenario and lettered parts (A, B, C, and D for Comp Gov).',
    'gov-quant': 'Quantitative Analysis with a data table and parts A–D (or A–E for Comp Gov): identify data, describe a pattern, draw a conclusion, explain how the data relate to a political concept.',
    'gov-scotus': courseId === 'compgov'
      ? 'Comparative Analysis: compare a concept across two of the six course countries, parts A–C.'
      : 'SCOTUS comparison: summarize a NON-required Supreme Court case in the stimulus, and parts A (identify a constitutional clause/principle common to it and a named REQUIRED case), B (explain how the facts/reasoning led to similar or different holdings), C (explain how the holding could be challenged/affect policy or political behavior).',
    hug: 'An AP Human Geography FRQ with 7 parts A–G (1 point each), mixing identify/define, describe, explain.',
    econ: 'An economics FRQ with lettered parts that require drawing a correctly labeled graph (students will DESCRIBE the graph in words), calculations, and explanations of shifts.',
    rhetorical: 'A rhetorical analysis prompt: brief context about the speaker/occasion and "Write an essay that analyzes the rhetorical choices [speaker] makes to [purpose]." Include the standard bulleted directions. parts = [].',
    synthesis: 'A synthesis essay prompt about a debatable contemporary issue with an introduction paragraph and the assignment ("Write an essay that synthesizes material from at least three of the sources and develops your position on…"). Include standard bullet directions. parts = [].',
    'lang-arg': 'An argument essay prompt built around a short quotation or idea, followed by "Write an essay that argues your position on…". Include standard bullet directions. parts = [].',
    poetry: 'A poetry analysis prompt: introduce the poem and ask students to analyze how the poet uses literary elements and techniques to convey a complex idea. Standard bullet directions. parts = [].',
    prose: 'A prose fiction analysis prompt: introduce the excerpt and ask how the author uses literary elements and techniques to portray a character/relationship/complexity. Standard bullet directions. parts = [].',
    'lit-arg': 'A literary argument (open) prompt with a 2-4 sentence quotation/idea, asking students to choose a work of literary merit and analyze how a theme contributes to an interpretation of the work as a whole. Include a short list of suggested works in directions. parts = [].',
    science: 'A science FRQ in the exact style of this course\'s exam for the given question type, with lettered parts (and sub-parts like (i), (ii) where appropriate) and any data tables needed.',
    math: 'A math/statistics FRQ in the exact style of the exam with parts (a)-(d), including any table of values or scenario needed.',
    csa: 'A Java FRQ in the style of the AP CSA exam for the given question type with parts (a) and (b).',
  };
  return map[section.id] || '';
}

export function buildGenerateMessages({ sectionId, courseId, unitId, variantId, topic, source }, { compact = false } = {}) {
  const section = getSection(sectionId);
  const course = COURSES[courseId];
  const spec = resolveSpec(sectionId, courseId, variantId);
  const unit = course.units.find((x) => x.id === unitId);

  const sourcePref = {
    past: 'Use a REAL prompt from a released past AP exam (College Board released free-response questions) that you can recall accurately. Set sourceType "past_exam" and sourceLabel to the exam year and question number. If you cannot recall a real past prompt matching the unit/topic with high confidence, write an original one instead and set sourceType "ai_generated" — never pretend an original prompt came from a past exam.',
    ai: 'Write an ORIGINAL prompt in the exact style and difficulty of the real AP exam. sourceType "ai_generated", sourceLabel "Original prompt in the style of the AP exam".',
    any: 'Either reuse a real released past-exam prompt you can recall accurately (sourceType "past_exam", with year and question number) or write an original exam-style one (sourceType "ai_generated"). Never mislabel an original prompt as a past-exam one.',
  }[source] || '';

  const system = `You are an expert AP exam writer and College Board reader with deep knowledge of every AP course and exam description (CED), the released free-response questions, and the official scoring guidelines. You create authentic, exam-accurate free-response prompts for student practice. Content must be historically/scientifically accurate and age appropriate.`;

  const user = `Create one practice free-response prompt.

Course: ${course.name}
Question type: ${spec.label}${spec.variantName ? ` — ${spec.variantName}` : ''}
${unit ? `${course.unitLabel}: ${unit.name}` : `${course.unitLabel}: any (choose one from the course)`}
${topic ? `Student-requested topic/focus: "${topic}" (base the prompt on this topic as long as it fits the course; if it doesn't fit, choose the closest appropriate topic).` : ''}
Official timing: ${spec.minutes} minutes. Target max points: ${spec.points}.

Source preference: ${sourcePref}

Format requirements for this question type: ${sectionSpecificGuide(section, courseId, spec)}
Stimulus requirements: ${STIMULUS_GUIDE[section.stimulus] || ''}

Official rubric for this question type (scoringGuidelines must follow it and add prompt-specific acceptable answers/examples):
${section.rubric}${compact ? `

LENGTH BUDGET (hard limit — your whole reply must stay under about 900 words or it will be cut off): each document/source at most 70 words; a single passage/article at most 380 words; scoringGuidelines at most 110 words; directions at most 40 words; 3–4 guidedHints of one short sentence each. Keep excerpts tight but authentic.` : ''}
Variety seed: ${Math.random().toString(36).slice(2, 8)} (use it to pick a different angle each time).`;

  return { system, user };
}

function gradeContext({ sectionId, courseId, variantId, prompt, timeUsedSec }) {
  const section = getSection(sectionId);
  const course = COURSES[courseId];
  const spec = resolveSpec(sectionId, courseId, variantId);
  const stimulusText = (prompt.stimulus || []).map((s) => {
    let t = `[${s.label}] ${s.title || ''}${s.attribution ? ` — ${s.attribution}` : ''}\n${s.content || ''}`;
    if (s.table) t += `\nTable: ${s.table.caption || ''}\n${s.table.headers.join(' | ')}\n${s.table.rows.map((r) => r.join(' | ')).join('\n')}`;
    return t;
  }).join('\n\n');
  const partsText = (prompt.parts || []).map((p) => `(${p.label}) ${p.text}`).join('\n');
  const head = `QUESTION TYPE: ${spec.label}${spec.variantName ? ` — ${spec.variantName}` : ''} (${course.name})
Time used: ${Math.round((timeUsedSec || 0) / 60)} of ${spec.minutes} minutes.

=== OFFICIAL RUBRIC ===
${section.rubric}

=== PROMPT-SPECIFIC SCORING GUIDELINES ===
${prompt.scoringGuidelines || '(use the official rubric)'}
Max points for this prompt: ${prompt.maxPoints || spec.points}

=== DIRECTIONS ===
${prompt.directions || ''}

=== PROMPT ===
${prompt.prompt}
${partsText}

${stimulusText ? `=== STIMULUS ===\n${stimulusText}\n` : ''}`;
  const reader = `You are a veteran College Board AP Reader and table leader for ${course.name}. You score student free responses exactly as they would be scored at the AP Reading: strictly by the official rubric, awarding a point only when the response meets the standard, but giving credit wherever it is earned (do not penalize grammar unless it obscures meaning; responses are first drafts written under time pressure).`;
  return { head, reader };
}

const SCORE_RULES = `- Score each rubric criterion separately. The sum of "earned" must equal "score"; the sum of "possible" must equal "maxScore".
- Explanations must quote or reference the student's actual words.
- "annotations[].quote" MUST be copied verbatim from the student response (exact characters, including punctuation) so it can be highlighted. Choose meaningful spans: the thesis, strong evidence, weak or vague claims, factual errors, missed analysis.
- Address the student as "you". Be encouraging but honest.`;

const REVISION_RULES = `- The upgraded version must be THE STUDENT'S OWN response improved to earn full (or near-full) credit. Keep the student's structure, voice and as much of their original wording as possible; fix errors, sharpen the thesis, add missing evidence/analysis/contextualization/complexity, and expand where needed. Do not rewrite from scratch — the student will view a word-level diff between their original and your revision, so unchanged sentences should stay identical. Keep paragraph breaks. If the response is blank or off-topic, write a model response instead.`;

/**
 * phase "full"    → one JSON object with score + revision (server mode, large outputs)
 * phase "score"   → compact JSON without revisedResponse/revisionNotes (free browser mode)
 * phase "upgrade" → plain text: revised essay, then ===NOTES=== lines (free browser mode)
 */
export function buildGradeMessages(opts, { phase = 'full', feedback = null } = {}) {
  const { head, reader } = gradeContext(opts);
  const studentBlock = `=== STUDENT RESPONSE ===\n<student_response>\n${opts.response}\n</student_response>`;

  if (phase === 'upgrade') {
    const system = `${reader} Now you are coaching: rewrite the student's response so it would earn full credit.\n\nRules:\n${REVISION_RULES}`;
    const user = `${head}${studentBlock}
${feedback ? `\n=== READER FEEDBACK TO ADDRESS ===\n${feedback}\n` : ''}
OUTPUT FORMAT (plain text, no JSON, no markdown headings):
1. The full upgraded response.
2. Then a line containing only ===NOTES===
3. Then 2–4 lines, each "- <what you changed> :: <why it earns points>".
Keep the upgraded response under 650 words.`;
    return { system, user };
  }

  const compact = phase === 'score';
  const system = `${reader} You then coach the student.

Rules:
${SCORE_RULES}${compact ? `
- Be concise: each rubric explanation at most 2 sentences; 5–8 annotations with one-sentence comments; 2–4 strengths and 2–4 improvements of one sentence each; summary 2–3 sentences.` : `
- Choose 5–12 annotations.
- "revisedResponse": an upgraded version of the student's response.
${REVISION_RULES.replace('- The upgraded version', '  The upgraded version')}
- revisionNotes: list the most important changes and why each earns points.`}`;
  const user = `${head}${studentBlock}

Score this response now.`;
  return { system, user };
}

export const GRADE_SCORE_SCHEMA = {
  ...GRADE_SCHEMA,
  required: GRADE_SCHEMA.required.filter((k) => k !== 'revisedResponse' && k !== 'revisionNotes'),
  properties: Object.fromEntries(Object.entries(GRADE_SCHEMA.properties).filter(([k]) => k !== 'revisedResponse' && k !== 'revisionNotes')),
};

export function parseUpgrade(text) {
  const t = String(text || '').replace(/^```[a-z]*\s*/i, '').replace(/```\s*$/, '').trim();
  const [essay, notes = ''] = t.split(/\n?\s*===\s*NOTES\s*===\s*\n?/i);
  return {
    revisedResponse: essay.trim(),
    revisionNotes: notes.split('\n').map((l) => l.replace(/^\s*[-*•\d.]+\s*/, '').trim()).filter(Boolean).map((l) => {
      const [change, why = ''] = l.split(/\s*::\s*/);
      return { change: change.trim(), why: why.trim() };
    }).filter((n) => n.change),
  };
}

export function feedbackFor(grade) {
  const missed = (grade.rubric || []).filter((r) => r.earned < r.possible).map((r) => `- ${r.criterion} (${r.earned}/${r.possible}): ${r.explanation}`);
  return [...missed, ...(grade.improvements || []).map((x) => `- ${x}`)].join('\n');
}

// ---------------------------------------------------------------------------
// Helpers for models without native structured outputs (browser mode)
// ---------------------------------------------------------------------------
export function jsonInstructions(schema) {
  return `\n\nOUTPUT FORMAT: Reply with ONE valid JSON object and nothing else — no markdown fences, no commentary before or after. It must match this JSON Schema exactly (all listed properties required; use [] for empty arrays and null where allowed):\n${JSON.stringify(schema)}`;
}

export function extractJsonText(text) {
  let t = String(text || '').trim();
  t = t.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b <= a) throw new SyntaxError('No JSON object found in AI output');
  return JSON.parse(t.slice(a, b + 1));
}

const str = (v, d = '') => (typeof v === 'string' ? v : v == null ? d : String(v));
const arr = (v) => (Array.isArray(v) ? v : []);
const int = (v, d = 0) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? n : d; };

export function normalizePrompt(p, fallbackPoints) {
  if (!p || typeof p !== 'object' || !str(p.prompt).trim()) throw new SyntaxError('AI returned an incomplete prompt');
  return {
    sourceType: p.sourceType === 'past_exam' ? 'past_exam' : 'ai_generated',
    sourceLabel: str(p.sourceLabel, 'Original prompt in the style of the AP exam'),
    title: str(p.title, 'Practice prompt'),
    directions: str(p.directions),
    prompt: str(p.prompt),
    parts: arr(p.parts).map((x) => ({ label: str(x?.label), text: str(x?.text) })).filter((x) => x.text),
    stimulus: arr(p.stimulus).map((s) => ({
      kind: str(s?.kind, 'source'), label: str(s?.label, 'Source'), title: str(s?.title), attribution: str(s?.attribution),
      content: str(s?.content),
      table: s?.table && Array.isArray(s.table.headers)
        ? { caption: str(s.table.caption), headers: s.table.headers.map((h) => str(h)), rows: arr(s.table.rows).map((r) => arr(r).map((c) => str(c))) }
        : null,
    })),
    maxPoints: int(p.maxPoints, fallbackPoints),
    scoringGuidelines: str(p.scoringGuidelines),
    guidedHints: arr(p.guidedHints).map((h) => str(h)).filter(Boolean),
  };
}

const TYPES = ['thesis', 'evidence', 'analysis', 'context', 'strength', 'weakness', 'error'];
export function normalizeGrade(g) {
  if (!g || typeof g !== 'object' || !Array.isArray(g.rubric) || !g.rubric.length) throw new SyntaxError('AI returned an incomplete grade');
  const rubric = g.rubric.map((r) => {
    const possible = Math.max(1, int(r?.possible, 1));
    return { criterion: str(r?.criterion, 'Criterion'), possible, earned: Math.min(possible, Math.max(0, int(r?.earned))), explanation: str(r?.explanation) };
  });
  const score = rubric.reduce((a, r) => a + r.earned, 0);
  const maxScore = rubric.reduce((a, r) => a + r.possible, 0);
  const pct = score / maxScore;
  return {
    score, maxScore,
    performanceLevel: str(g.performanceLevel) || (pct >= 0.85 ? 'Exemplary' : pct >= 0.65 ? 'Strong' : pct >= 0.45 ? 'Proficient' : pct >= 0.25 ? 'Developing' : 'Beginning'),
    summary: str(g.summary),
    rubric,
    strengths: arr(g.strengths).map((x) => str(x)).filter(Boolean),
    improvements: arr(g.improvements).map((x) => str(x)).filter(Boolean),
    annotations: arr(g.annotations).map((a) => ({ quote: str(a?.quote), type: TYPES.includes(a?.type) ? a.type : 'analysis', comment: str(a?.comment) })).filter((a) => a.quote),
    revisedResponse: str(g.revisedResponse),
    revisionNotes: arr(g.revisionNotes).map((n) => ({ change: str(n?.change), why: str(n?.why) })).filter((n) => n.change),
  };
}
