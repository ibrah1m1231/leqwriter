import Anthropic from '@anthropic-ai/sdk';
import { COURSES, getSection, resolveSpec } from '../public/js/data.js';
import { mockPrompt, mockGrade } from './mock.js';

const MODEL = process.env.AI_MODEL || 'claude-opus-5-5';
const GEN_EFFORT = process.env.AI_GENERATE_EFFORT || 'low';
const GRADE_EFFORT = process.env.AI_GRADE_EFFORT || 'medium';
const USE_FALLBACKS = process.env.AI_FALLBACKS !== 'off';

export const aiConfigured = Boolean(process.env.ANTHROPIC_API_KEY);
export const mockMode = !aiConfigured && process.env.MOCK_AI !== 'off';

const client = aiConfigured ? new Anthropic() : null;

// ---------------------------------------------------------------------------
// JSON schemas for structured outputs
// ---------------------------------------------------------------------------
const nullableString = { anyOf: [{ type: 'string' }, { type: 'null' }] };

const PROMPT_SCHEMA = {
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

const GRADE_SCHEMA = {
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

function buildGenerateMessages({ sectionId, courseId, unitId, variantId, topic, source }) {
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
${section.rubric}`;

  return { system, user };
}

function buildGradeMessages({ sectionId, courseId, variantId, prompt, response, timeUsedSec }) {
  const section = getSection(sectionId);
  const course = COURSES[courseId];
  const spec = resolveSpec(sectionId, courseId, variantId);

  const stimulusText = (prompt.stimulus || []).map((s) => {
    let t = `[${s.label}] ${s.title || ''}${s.attribution ? ` — ${s.attribution}` : ''}\n${s.content || ''}`;
    if (s.table) t += `\nTable: ${s.table.caption || ''}\n${s.table.headers.join(' | ')}\n${s.table.rows.map((r) => r.join(' | ')).join('\n')}`;
    return t;
  }).join('\n\n');
  const partsText = (prompt.parts || []).map((p) => `(${p.label}) ${p.text}`).join('\n');

  const system = `You are a veteran College Board AP Reader and table leader for ${course.name}. You score student free responses exactly as they would be scored at the AP Reading: strictly by the official rubric, awarding a point only when the response meets the standard, but giving credit wherever it is earned (do not penalize grammar unless it obscures meaning; responses are first drafts written under time pressure). You then coach the student.

Rules:
- Score each rubric criterion separately. The sum of "earned" must equal "score"; the sum of "possible" must equal "maxScore".
- Explanations must quote or reference the student's actual words.
- "annotations[].quote" MUST be copied verbatim from the student response (exact characters, including punctuation) so it can be highlighted. Choose 5–12 meaningful spans: the thesis, strong evidence, weak or vague claims, factual errors, missed analysis.
- "revisedResponse" is an upgraded version of THE STUDENT'S OWN response that would earn full (or near-full) credit. Keep the student's structure, voice and as much of their original wording as possible; fix errors, sharpen the thesis, add missing evidence/analysis/contextualization/complexity, and expand where needed. Do not rewrite from scratch — the student will view a word-level diff between their original and your revision, so unchanged sentences should stay identical. Keep paragraph breaks (\\n\\n). If the response is blank or off-topic, write a model response instead.
- revisionNotes: list the most important changes and why each earns points.
- Address the student as "you". Be encouraging but honest.`;

  const user = `QUESTION TYPE: ${spec.label}${spec.variantName ? ` — ${spec.variantName}` : ''} (${course.name})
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

${stimulusText ? `=== STIMULUS ===\n${stimulusText}\n` : ''}
=== STUDENT RESPONSE ===
<student_response>
${response}
</student_response>

Score this response now.`;

  return { system, user };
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
  return extractJson(message);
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
  return extractJson(message);
}

export function describeAiError(error) {
  if (error instanceof Anthropic.AuthenticationError) return { status: 500, message: 'The server\'s ANTHROPIC_API_KEY is invalid.' };
  if (error instanceof Anthropic.RateLimitError) return { status: 429, message: 'The AI is busy right now (rate limited). Wait a moment and try again.' };
  if (error instanceof Anthropic.BadRequestError) return { status: 400, message: `AI request error: ${error.message}` };
  if (error instanceof Anthropic.APIError) return { status: 502, message: `AI service error (${error.status ?? 'network'}). Please try again.` };
  if (error instanceof SyntaxError) return { status: 502, message: 'The AI returned malformed output. Please try again.' };
  return { status: error.status || 500, message: error.message || 'Unexpected error' };
}

export const aiInfo = { model: MODEL, mock: mockMode, configured: aiConfigured };
