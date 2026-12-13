// Demo responses used when no ANTHROPIC_API_KEY is configured (local development / UI testing).
import { COURSES, getSection, resolveSpec } from '../public/js/data.js';

const FAST = process.env.MOCK_AI_FAST === 'on'; // tests: skip artificial delays
const sleep = (ms) => (FAST ? Promise.resolve() : new Promise((r) => setTimeout(r, ms)));
// Plausible token counts so the cost dashboard has something to show in mock mode (model 'mock').
const fakeUsage = (inChars, outChars) => ({ input_tokens: Math.round(inChars / 4) + 1500, output_tokens: Math.round(outChars / 4) });

export async function mockPrompt({ sectionId, courseId, unitId, topic }) {
  await sleep(900);
  const section = getSection(sectionId);
  const course = COURSES[courseId];
  const spec = resolveSpec(sectionId, courseId);
  const unit = course.units.find((u) => u.id === unitId) || course.units[0];
  const stim = [];
  if (section.stimulus === 'documents') {
    for (let i = 1; i <= 7; i++) {
      stim.push({ kind: 'document', label: `Document ${i}`, title: `Sample source ${i}`, attribution: 'Demo mode — add an API key for real documents', content: `This is placeholder text for document ${i} about ${unit.name}.`, table: null });
    }
  } else if (['article', 'sources', 'passage', 'scenario', 'data', 'code'].includes(section.stimulus)) {
    stim.push({
      kind: section.stimulus === 'data' ? 'data' : 'article', label: 'Source A', title: 'Demo stimulus',
      attribution: 'Demo mode', content: 'Researchers randomly assigned 120 college students to two groups…\nResults: the experimental group scored higher (M = 82, SD = 6) than the control group (M = 74, SD = 7).',
      table: section.stimulus === 'data' ? { caption: 'Voter turnout by age, 2020', headers: ['Age', 'Turnout %'], rows: [['18–29', '51'], ['30–44', '60'], ['45–64', '69'], ['65+', '74']] } : null,
    });
  }
  const parts = ['saq', 'aaq', 'ebq', 'gov-concept', 'gov-quant', 'gov-scotus', 'hug', 'econ', 'science', 'math', 'csa'].includes(sectionId)
    ? [{ label: 'A', text: 'Identify one specific example related to the topic.' }, { label: 'B', text: 'Describe one effect of that example.' }, { label: 'C', text: 'Explain one reason why that effect occurred.' }]
    : [];
  const prompt = {
    sourceType: 'ai_generated',
    sourceLabel: 'Demo mode — set ANTHROPIC_API_KEY for real prompts',
    title: topic ? `Demo: ${topic}` : `Demo ${section.abbr}: ${unit.name}`,
    directions: `Suggested writing time: ${spec.minutes} minutes. This is a demo prompt.`,
    prompt: `Evaluate the extent to which ${topic || unit.name.replace(/^Period \d: /, 'developments from ')} changed society in this period.`,
    parts,
    stimulus: stim,
    maxPoints: spec.points,
    scoringGuidelines: 'Demo scoring guidelines.',
    guidedHints: ['Think about political, economic and social changes.', 'Pick two specific pieces of evidence you know well.', 'Consider what stayed the same for the complexity point.'],
  };
  return { prompt, usage: fakeUsage(400, JSON.stringify(prompt).length), model: 'mock' };
}

export async function mockGrade({ sectionId, courseId, variantId, response }, onDelta) {
  if (response.includes('MOCK_FAIL')) { // lets tests and local runs exercise the failure path
    await sleep(50);
    throw Object.assign(new Error('Mock AI failure (MOCK_FAIL in response).'), { status: 502, usage: fakeUsage(response.length, 200), model: 'mock' });
  }
  const spec = resolveSpec(sectionId, courseId, variantId);
  const sentences = response.match(/[^.!?\n]+[.!?]?/g)?.map((s) => s.trim()).filter((s) => s.split(' ').length > 3) || [];
  const annotations = sentences.slice(0, 5).map((s, i) => ({
    quote: s.split(' ').slice(0, 10).join(' '),
    type: ['thesis', 'evidence', 'analysis', 'weakness', 'error'][i],
    comment: ['This works as a thesis but needs a clearer line of reasoning.', 'Good specific evidence.', 'Explain HOW this proves your claim.', 'Too vague — name a specific event or person.', 'Check this fact.'][i],
  }));
  const paras = response.split(/\n\s*\n/);
  paras[0] = `In the decades leading up to this period, sweeping economic and political changes set the stage for conflict. ${paras[0]}`;
  const revised = paras.join('\n\n').replace(/\bgood\b/gi, 'significant').replace(/\bthings\b/gi, 'developments')
    + '\n\nHowever, these changes were not universal; many continuities persisted, which shows the complexity of the period.';
  const score = Math.max(1, Math.round(spec.points * 0.55));
  const grade = {
    score, maxScore: spec.points, performanceLevel: 'Proficient',
    summary: 'Demo grading: you have a clear starting argument, but your evidence needs more explanation to earn the higher analysis points. Add an API key to get real AP-rubric grading.',
    rubric: [
      { criterion: 'Thesis/Claim', earned: 1, possible: 1, explanation: 'Your opening makes a defensible claim.' },
      { criterion: 'Contextualization', earned: 0, possible: 1, explanation: 'Broader context is missing.' },
      { criterion: 'Evidence', earned: Math.max(0, score - 1), possible: Math.max(1, spec.points - 2), explanation: 'Some specific evidence, but not consistently tied to the argument.' },
    ].map((r, i, arr) => (i === arr.length - 1 ? r : r)),
    strengths: ['Clear organization', 'Direct answer to the prompt'],
    improvements: ['Add contextualization before your thesis', 'Explain how each piece of evidence supports your claim', 'Address a counterargument for complexity'],
    annotations,
    revisedResponse: revised,
    revisionNotes: [{ change: 'Added contextualization sentence', why: 'Earns the contextualization point.' }, { change: 'Added a complexity sentence', why: 'Shows nuanced understanding.' }],
  };
  // fix rubric sum to equal score/maxScore
  const possibleSum = grade.rubric.reduce((a, r) => a + r.possible, 0);
  grade.maxScore = possibleSum;
  grade.score = grade.rubric.reduce((a, r) => a + r.earned, 0);
  const json = JSON.stringify(grade);
  for (let i = 0; i < json.length; i += 60) { onDelta(json.slice(i, i + 60)); await sleep(12); }
  return { grade, usage: fakeUsage(response.length + 3000, json.length), model: 'mock' };
}
