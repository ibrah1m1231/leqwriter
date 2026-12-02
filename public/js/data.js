// Shared catalog of AP courses, units and free-response question types.
// Imported by the browser (ES module) and by the Node server.

export const CATEGORIES = [
  { id: 'history', name: 'History', hue: 265 },
  { id: 'social', name: 'Social Sciences', hue: 190 },
  { id: 'english', name: 'English', hue: 330 },
  { id: 'stem', name: 'Math, Science & CS', hue: 150 },
];

const u = (...names) => names.map((n, i) => ({ id: `u${i + 1}`, name: n }));

export const COURSES = {
  apush: {
    name: 'AP U.S. History', short: 'APUSH', unitLabel: 'Period',
    units: u('Period 1: 1491–1607', 'Period 2: 1607–1754', 'Period 3: 1754–1800', 'Period 4: 1800–1848',
      'Period 5: 1844–1877', 'Period 6: 1865–1898', 'Period 7: 1890–1945', 'Period 8: 1945–1980', 'Period 9: 1980–Present'),
  },
  apwh: {
    name: 'AP World History: Modern', short: 'APWH', unitLabel: 'Unit',
    units: u('The Global Tapestry (c. 1200–1450)', 'Networks of Exchange (c. 1200–1450)', 'Land-Based Empires (c. 1450–1750)',
      'Transoceanic Interconnections (c. 1450–1750)', 'Revolutions (c. 1750–1900)', 'Consequences of Industrialization (c. 1750–1900)',
      'Global Conflict (c. 1900–present)', 'Cold War and Decolonization (c. 1900–present)', 'Globalization (c. 1900–present)'),
  },
  apeh: {
    name: 'AP European History', short: 'APEH', unitLabel: 'Unit',
    units: u('Renaissance and Exploration', 'Age of Reformation', 'Absolutism and Constitutionalism',
      'Scientific, Philosophical, and Political Developments', 'Conflict, Crisis, and Reaction in the Late 18th Century',
      'Industrialization and Its Effects', '19th-Century Perspectives and Political Developments',
      '20th-Century Global Conflicts', 'Cold War and Contemporary Europe'),
  },
  apgov: {
    name: 'AP U.S. Government & Politics', short: 'AP Gov', unitLabel: 'Unit',
    units: u('Foundations of American Democracy', 'Interactions Among Branches of Government', 'Civil Liberties and Civil Rights',
      'American Political Ideologies and Beliefs', 'Political Participation'),
  },
  compgov: {
    name: 'AP Comparative Government & Politics', short: 'Comp Gov', unitLabel: 'Unit',
    units: u('Political Systems, Regimes, and Governments', 'Political Institutions', 'Political Culture and Participation',
      'Party and Electoral Systems and Citizen Organizations', 'Political and Economic Changes and Development'),
  },
  appsych: {
    name: 'AP Psychology', short: 'AP Psych', unitLabel: 'Unit',
    units: u('Biological Bases of Behavior', 'Cognition', 'Development and Learning', 'Social Psychology and Personality',
      'Mental and Physical Health'),
  },
  aphug: {
    name: 'AP Human Geography', short: 'AP HuG', unitLabel: 'Unit',
    units: u('Thinking Geographically', 'Population and Migration Patterns and Processes', 'Cultural Patterns and Processes',
      'Political Patterns and Processes', 'Agriculture and Rural Land-Use Patterns and Processes',
      'Cities and Urban Land-Use Patterns and Processes', 'Industrial and Economic Development Patterns and Processes'),
  },
  apmacro: {
    name: 'AP Macroeconomics', short: 'AP Macro', unitLabel: 'Unit',
    units: u('Basic Economic Concepts', 'Economic Indicators and the Business Cycle', 'National Income and Price Determination',
      'Financial Sector', 'Long-Run Consequences of Stabilization Policies', 'Open Economy—International Trade and Finance'),
  },
  apmicro: {
    name: 'AP Microeconomics', short: 'AP Micro', unitLabel: 'Unit',
    units: u('Basic Economic Concepts', 'Supply and Demand', 'Production, Cost, and the Perfect Competition Model',
      'Imperfect Competition', 'Factor Markets', 'Market Failure and the Role of Government'),
  },
  aplang: {
    name: 'AP English Language & Composition', short: 'AP Lang', unitLabel: 'Theme',
    units: u('Education & Learning', 'Technology & Society', 'Environment & Nature', 'Ethics & Morality', 'Politics & Civic Life',
      'Media & Culture', 'Work & Economics', 'Arts & Creativity', 'Identity & Community', 'Science & Progress'),
  },
  aplit: {
    name: 'AP English Literature & Composition', short: 'AP Lit', unitLabel: 'Unit',
    units: u('Short Fiction I', 'Poetry I', 'Longer Fiction or Drama I', 'Short Fiction II', 'Poetry II',
      'Longer Fiction or Drama II', 'Short Fiction III', 'Poetry III', 'Longer Fiction or Drama III'),
  },
  apbio: {
    name: 'AP Biology', short: 'AP Bio', unitLabel: 'Unit',
    units: u('Chemistry of Life', 'Cell Structure and Function', 'Cellular Energetics', 'Cell Communication and Cell Cycle',
      'Heredity', 'Gene Expression and Regulation', 'Natural Selection', 'Ecology'),
  },
  apchem: {
    name: 'AP Chemistry', short: 'AP Chem', unitLabel: 'Unit',
    units: u('Atomic Structure and Properties', 'Compound Structure and Properties', 'Properties of Substances and Mixtures',
      'Chemical Reactions', 'Kinetics', 'Thermochemistry', 'Equilibrium', 'Acids and Bases',
      'Thermodynamics and Electrochemistry'),
  },
  apes: {
    name: 'AP Environmental Science', short: 'APES', unitLabel: 'Unit',
    units: u('The Living World: Ecosystems', 'The Living World: Biodiversity', 'Populations', 'Earth Systems and Resources',
      'Land and Water Use', 'Energy Resources and Consumption', 'Atmospheric Pollution', 'Aquatic and Terrestrial Pollution',
      'Global Change'),
  },
  apphys1: {
    name: 'AP Physics 1', short: 'Physics 1', unitLabel: 'Unit',
    units: u('Kinematics', 'Force and Translational Dynamics', 'Work, Energy, and Power', 'Linear Momentum',
      'Torque and Rotational Dynamics', 'Energy and Momentum of Rotating Systems', 'Oscillations', 'Fluids'),
  },
  apcalcab: {
    name: 'AP Calculus AB', short: 'Calc AB', unitLabel: 'Unit',
    units: u('Limits and Continuity', 'Differentiation: Definition and Fundamental Properties',
      'Differentiation: Composite, Implicit, and Inverse Functions', 'Contextual Applications of Differentiation',
      'Analytical Applications of Differentiation', 'Integration and Accumulation of Change', 'Differential Equations',
      'Applications of Integration'),
  },
  apstats: {
    name: 'AP Statistics', short: 'AP Stats', unitLabel: 'Unit',
    units: u('Exploring One-Variable Data', 'Exploring Two-Variable Data', 'Collecting Data',
      'Probability, Random Variables, and Probability Distributions', 'Sampling Distributions',
      'Inference for Categorical Data: Proportions', 'Inference for Quantitative Data: Means',
      'Inference for Categorical Data: Chi-Square', 'Inference for Quantitative Data: Slopes'),
  },
  apcsa: {
    name: 'AP Computer Science A', short: 'AP CSA', unitLabel: 'Unit',
    units: u('Using Objects and Methods', 'Selection and Iteration', 'Class Creation', 'Data Collections'),
  },
};

// ---------------------------------------------------------------------------
// Rubrics (summaries of the College Board scoring rubrics)
// ---------------------------------------------------------------------------
const HISTORY_LEQ_RUBRIC = `AP History LEQ Rubric (6 points)
A. Thesis/Claim (0–1): Responds to the prompt with a historically defensible thesis/claim that establishes a line of reasoning. Must be in the introduction or conclusion; cannot just restate the prompt.
B. Contextualization (0–1): Describes a broader historical context relevant to the prompt (events/developments before, during, or continuing after the period). Must be more than a phrase or passing reference.
C. Evidence (0–2): 1 pt – Provides at least two specific historical examples relevant to the topic. 2 pts – Supports an argument in response to the prompt using specific and relevant examples of evidence.
D. Analysis & Reasoning (0–2): 1 pt – Uses historical reasoning (comparison, causation, or continuity and change) to frame or structure an argument. 2 pts – Demonstrates a complex understanding of the historical development (e.g., analyzing multiple variables, explaining both similarity and difference / continuity and change / causes and effects, explaining relevant connections across periods, or corroborating/qualifying/modifying an argument with diverse evidence).`;

const HISTORY_DBQ_RUBRIC = `AP History DBQ Rubric (7 points)
A. Thesis/Claim (0–1): Historically defensible thesis that establishes a line of reasoning; in the introduction or conclusion.
B. Contextualization (0–1): Describes a broader historical context relevant to the prompt.
C. Evidence from the Documents (0–2): 1 pt – Accurately describes the content of at least three documents to address the topic. 2 pts – Supports an argument using at least four documents.
D. Evidence Beyond the Documents (0–1): Uses at least one additional specific piece of historical evidence (not in the documents) relevant to an argument about the prompt.
E. Analysis & Reasoning – Sourcing (0–1): For at least two documents, explains how or why the document's point of view, purpose, historical situation, and/or audience is relevant to an argument.
F. Analysis & Reasoning – Complexity (0–1): Demonstrates a complex understanding of the historical development (e.g., multiple variables, sourcing all/most documents, corroborating/qualifying/modifying an argument).`;

const SAQ_RUBRIC = `AP History SAQ Rubric (3 points)
Each part (a, b, c) earns 1 point if it accurately and directly answers the task verb (identify, describe, explain) with specific, relevant historical evidence. "Explain" requires reasoning (how/why), not just a statement. No thesis is required; full sentences are required.`;

const AAQ_RUBRIC = `AP Psychology Article Analysis Question (AAQ) Rubric (7 points)
Students read a summary of a research study and answer parts A–F:
A. Identify the research method used in the study.
B. State the operational definition of a variable in the study.
C. Describe what the data/statistics indicate about the results.
D. Identify at least one ethical guideline applied by the researchers.
E. Explain the extent to which the findings may or may not be generalizable, using specific and relevant evidence from the study.
F. Explain how at least one of the research findings supports or refutes the researchers' hypothesis.
Each point requires accurate psychological terminology tied explicitly to details of the study. Generic answers that are not anchored in the study do not earn points.`;

const EBQ_RUBRIC = `AP Psychology Evidence-Based Question (EBQ) Rubric (7 points)
Students read three sources and build an argument.
A. Claim (1 pt): Propose a specific and defensible claim that responds to the question.
B. Evidence & Explanation from one source: Provide specific evidence from one source (cited) that supports the claim, and explain how that evidence supports the claim using a relevant psychological concept or theory.
C. Evidence & Explanation from a different source: Provide specific evidence from a second, different source (cited) that supports the claim, and explain how it supports the claim using a psychological concept or theory.
Points are lost for evidence that is not cited, explanations that do not connect back to the claim, or misused psychological terms.`;

const GOV_ARG_RUBRIC = `AP Gov Argument Essay Rubric (6 points)
A. Claim/Thesis (0–1): Articulates a defensible claim or thesis that responds to the prompt and establishes a line of reasoning.
B. Evidence (0–3): 1 pt – One piece of specific, accurate evidence relevant to the topic. 2 pts – One piece of specific, accurate evidence from one of the listed foundational documents that supports the claim. 3 pts – Two pieces of specific, accurate evidence that support the claim: one from a listed foundational document and a second from a different foundational document or from knowledge of course concepts.
C. Reasoning (0–1): Uses reasoning to explain why or how the evidence supports the claim or thesis.
D. Responds to Alternative Perspectives (0–1): Responds to an opposing or alternate perspective using refutation, concession, or rebuttal consistent with the thesis.`;

const LANG_RUBRIC = (task) => `AP English 6-point Analytic Rubric – ${task}
Row A. Thesis (0–1): Responds to the prompt with a defensible thesis that ${task === 'Rhetorical Analysis' ? 'analyzes the writer\'s rhetorical choices' : task === 'Synthesis' ? 'responds to the prompt using at least three sources' : 'responds to the prompt'}.
Row B. Evidence & Commentary (0–4):
  1 – Provides evidence mostly general; summarizes rather than explains.
  2 – Some specific evidence; commentary explains some evidence but may be limited/simplistic${task === 'Synthesis' ? '; references at least three sources' : ''}.
  3 – Specific evidence to support all claims in a line of reasoning; explains how some evidence supports the line of reasoning${task === 'Rhetorical Analysis' ? ' and at least one rhetorical choice' : ''}.
  4 – Specific evidence to support all claims in a line of reasoning; consistently explains how the evidence supports the line of reasoning${task === 'Rhetorical Analysis' ? ' and how multiple rhetorical choices contribute to the writer\'s purpose' : ''}.
Row C. Sophistication (0–1): Demonstrates sophistication of thought and/or a complex understanding of the rhetorical situation (e.g., explaining significance/relevance in a broader context, articulating tensions, vivid and persuasive style). Must be part of the argument, not a phrase or reference.`;

const LIT_RUBRIC = (task) => `AP English Literature 6-point Rubric – ${task}
Row A. Thesis (0–1): Responds to the prompt with a defensible interpretation of the ${task === 'Literary Argument' ? 'selected work' : 'passage'}.
Row B. Evidence & Commentary (0–4):
  1 – Mostly summary or general references; little explanation.
  2 – Some specific textual evidence; explains some of it but connections are limited or uneven.
  3 – Specific evidence to support all claims in a line of reasoning; explains how some evidence supports the reasoning and relates to literary elements/techniques.
  4 – Specific evidence to support all claims in a line of reasoning; consistently explains how evidence supports the reasoning and how literary techniques contribute to the interpretation.
Row C. Sophistication (0–1): Develops a complex literary argument (e.g., significance of the work in a broader context, alternative interpretations, tensions/complexities, effective vivid style).`;

const GENERIC_FRQ_RUBRIC = `Question-specific AP scoring guidelines are generated with each prompt. Each part is scored against its own criteria (identify / describe / explain / calculate / justify). Points require correct content, correct use of course vocabulary, and, where asked, supporting reasoning, units, or work shown.`;

// ---------------------------------------------------------------------------
// Guided-mode templates
// ---------------------------------------------------------------------------
const LEQ_TEMPLATE = [
  { title: 'Contextualization', tip: '3–4 sentences on the bigger picture BEFORE/DURING the period that sets up your argument. End by linking it to the prompt.', starter: 'In the years leading up to [period], ' },
  { title: 'Thesis', tip: 'One or two sentences that answer the prompt and preview 2–3 categories of reasoning. Add "although…" to set up complexity.', starter: 'Although [counter-point], [topic] was largely [claim] because [reason 1] and [reason 2].' },
  { title: 'Body ¶1 – Reason 1', tip: 'Topic sentence → two specific pieces of evidence (names, dates, laws, events) → explain HOW each proves your claim.', starter: 'One major way that [claim] was through [reason 1]. For example, ' },
  { title: 'Body ¶2 – Reason 2', tip: 'Same structure. Use historical reasoning words: "as a result", "in contrast", "this continued…".', starter: 'Furthermore, [reason 2] also [claim]. This is shown by ' },
  { title: 'Body ¶3 – Complexity', tip: 'Address a counter-argument, an exception, or a change/continuity to earn the complexity point.', starter: 'However, it is important to note that ' },
  { title: 'Conclusion', tip: 'Restate the thesis in new words and connect to a later period or broader theme.', starter: 'Ultimately, ' },
];

const DBQ_TEMPLATE = [
  { title: 'Contextualization', tip: 'Describe the broader historical context before the documents begin.', starter: 'Prior to [period], ' },
  { title: 'Thesis', tip: 'Defensible claim with a line of reasoning; group the documents into 2–3 categories.', starter: 'While [counterclaim], [topic] was primarily driven by [category 1] and [category 2].' },
  { title: 'Body ¶1 – Category 1 (Docs)', tip: 'Use 2–3 documents. Describe each document\'s content, then tie it to your claim. Source at least one (HIPP: Historical situation, Intended audience, Purpose, Point of view).', starter: 'One cause of [topic] was [category 1]. In Document [#], [author] argues that … This is significant because …' },
  { title: 'Body ¶2 – Category 2 (Docs)', tip: 'Use 2–3 more documents and bring in one outside piece of evidence not found in any document.', starter: 'Additionally, [category 2] … As seen in Document [#], …' },
  { title: 'Sourcing (HIPP)', tip: 'For at least two documents explain WHY the author\'s point of view/purpose/audience/situation matters to your argument.', starter: 'Because [author] was [identity/role], their purpose was likely to … which suggests …' },
  { title: 'Complexity & Conclusion', tip: 'Qualify the argument or connect across time; restate thesis.', starter: 'However, this was not universally true, as Document [#] shows … Ultimately, ' },
];

const SAQ_TEMPLATE = [
  { title: 'Part A – ACE', tip: 'Answer the question directly in the first sentence. Cite specific evidence. Explain (if asked) with "because/which led to".', starter: 'a) One [thing asked for] was ' },
  { title: 'Part B – ACE', tip: 'New piece of evidence; don\'t reuse Part A. Match the task verb exactly.', starter: 'b) ' },
  { title: 'Part C – ACE', tip: 'Be specific: names, dates, laws, events. 2–3 sentences is enough.', starter: 'c) ' },
];

const AAQ_TEMPLATE = [
  { title: 'A – Research Method', tip: 'Name the method exactly (experiment, correlational study, case study, naturalistic observation, meta-analysis, survey…) and point to the detail that proves it.', starter: 'A) The research method used was a(n) [method], because the researchers ' },
  { title: 'B – Operational Definition', tip: 'State HOW the variable was measured in this study (numbers, scale, behavior), not a dictionary definition.', starter: 'B) [Variable] was operationally defined as ' },
  { title: 'C – Data / Statistics', tip: 'Describe what the numbers show (means, SD, correlation direction/strength, significance).', starter: 'C) The data indicate that ' },
  { title: 'D – Ethical Guideline', tip: 'Informed consent, informed assent, debriefing, confidentiality, protection from harm, IRB approval… tie to the study.', starter: 'D) One ethical guideline applied was ' },
  { title: 'E – Generalizability', tip: 'Discuss sample size, representativeness, random sampling — use specific details from the article.', starter: 'E) The findings may [not] be generalizable because the sample ' },
  { title: 'F – Support/Refute Hypothesis', tip: 'Restate hypothesis, cite a result, and say whether it supports or refutes it and why.', starter: 'F) The finding that … supports the hypothesis that … because ' },
];

const EBQ_TEMPLATE = [
  { title: 'A – Claim', tip: 'A specific, defensible claim that directly answers the question. One sentence.', starter: 'A) ' },
  { title: 'B – Evidence (Source 1)', tip: 'Quote/paraphrase a specific finding and cite the source (e.g., "(Source A)").', starter: 'B) (i) According to Source [A], ' },
  { title: 'B – Explanation', tip: 'Explain HOW the evidence supports your claim using a psychological concept/theory by name.', starter: '(ii) This supports the claim because, according to [psych concept], ' },
  { title: 'C – Evidence (Source 2)', tip: 'Use a DIFFERENT source. Cite it.', starter: 'C) (i) Source [B] found that ' },
  { title: 'C – Explanation', tip: 'Connect to the claim with a (possibly different) psychological concept.', starter: '(ii) This evidence supports the claim because ' },
];

const GOV_ARG_TEMPLATE = [
  { title: 'Thesis', tip: 'Take a clear side and give a line of reasoning.', starter: '[Position] because [reason 1] and [reason 2].' },
  { title: 'Evidence 1 – Foundational Document', tip: 'Use one of the listed foundational documents. Be specific (quote or paraphrase).', starter: 'In Federalist No. [#]/[document], ' },
  { title: 'Reasoning', tip: 'Explain WHY/HOW the evidence supports your thesis.', starter: 'This supports my claim because ' },
  { title: 'Evidence 2', tip: 'A second foundational document, or a course concept / real-world example.', starter: 'Additionally, ' },
  { title: 'Alternate Perspective', tip: 'State an opposing view, then refute, concede, or rebut it.', starter: 'Some may argue that … However, ' },
  { title: 'Conclusion', tip: 'Restate your claim briefly.', starter: 'Therefore, ' },
];

const PARTS_TEMPLATE = (extra = []) => [
  { title: 'Read the task verbs', tip: 'Identify = name it. Describe = give details. Explain = how/why with reasoning. Calculate = show work + units. Justify = cite evidence.', starter: '' },
  { title: 'Part A', tip: 'Label every part. Answer in the first sentence, then support.', starter: 'A) ' },
  { title: 'Part B', tip: 'Use course vocabulary precisely; one idea per part.', starter: 'B) ' },
  { title: 'Part C', tip: 'If asked to explain, include "because…" and a cause → effect link.', starter: 'C) ' },
  ...extra,
];

const LANG_TEMPLATE = {
  rhetorical: [
    { title: 'Introduction + Thesis', tip: 'SPACECAT: Speaker, Purpose, Audience, Context, Exigence. Thesis names the writer\'s purpose and the choices they make.', starter: 'In [text], [speaker] seeks to [purpose] for [audience] by [choice 1] and [choice 2].' },
    { title: 'Body ¶1 – Choice 1', tip: 'Name the choice (not just "ethos") → embed a short quote → explain how it advances the purpose with the audience.', starter: 'First, [speaker] [verb: invokes / juxtaposes / recounts] …' },
    { title: 'Body ¶2 – Choice 2', tip: 'Track how the argument develops/shifts across the passage.', starter: 'As the passage progresses, [speaker] shifts to …' },
    { title: 'Body ¶3 – Choice 3 / Complexity', tip: 'Explain tensions or the broader rhetorical situation for the sophistication point.', starter: 'Ultimately, ' },
    { title: 'Conclusion', tip: 'Explain the significance of the writer\'s choices.', starter: 'Through these choices, ' },
  ],
  synthesis: [
    { title: 'Introduction + Thesis', tip: 'Take a nuanced position on the issue.', starter: 'While [concession], [position] because [reason 1] and [reason 2].' },
    { title: 'Body ¶1 – Reason 1 (2 sources)', tip: 'Claim → cite source (Source A) → commentary in your own voice.', starter: 'First, ' },
    { title: 'Body ¶2 – Reason 2 (1–2 sources)', tip: 'You need at least 3 different sources across the essay.', starter: 'Moreover, ' },
    { title: 'Counterargument', tip: 'Use a source that disagrees, then respond.', starter: 'Critics, such as the author of Source [X], contend that … However, ' },
    { title: 'Conclusion', tip: 'Broaden the implications.', starter: 'In the end, ' },
  ],
  argument: [
    { title: 'Introduction + Thesis', tip: 'Defensible, nuanced position.', starter: '[Position] because [reason 1] and [reason 2].' },
    { title: 'Body ¶1', tip: 'Specific evidence: history, current events, literature, personal experience. Then explain.', starter: 'Consider ' },
    { title: 'Body ¶2', tip: 'Different kind of evidence than ¶1.', starter: 'Similarly, ' },
    { title: 'Counterargument', tip: 'Acknowledge complexity.', starter: 'Admittedly, … yet ' },
    { title: 'Conclusion', tip: 'Why does this matter?', starter: 'Ultimately, ' },
  ],
  lit: [
    { title: 'Introduction + Thesis', tip: 'Interpretive claim about meaning/complexity + the techniques that create it.', starter: 'In [title], [author] uses [technique 1] and [technique 2] to reveal [interpretation].' },
    { title: 'Body ¶1', tip: 'Embedded quotes + explain how the technique creates meaning.', starter: 'Early in the passage, ' },
    { title: 'Body ¶2', tip: 'Trace a shift or development.', starter: 'As the text shifts, ' },
    { title: 'Body ¶3 / Complexity', tip: 'Tensions, ambiguity, alternative readings.', starter: 'Yet the text resists a simple reading: ' },
    { title: 'Conclusion', tip: 'Significance for the work as a whole.', starter: 'Ultimately, ' },
  ],
};

// ---------------------------------------------------------------------------
// Sections (question types). Variants are per-course when present.
// ---------------------------------------------------------------------------
export const SECTIONS = [
  {
    id: 'leq', abbr: 'LEQ', name: 'Long Essay Question', category: 'history', icon: '✒️',
    desc: 'Build a historical argument around comparison, causation or continuity & change.',
    courses: ['apush', 'apwh', 'apeh'], minutes: 40, points: 6, stimulus: 'none',
    rubric: HISTORY_LEQ_RUBRIC, template: LEQ_TEMPLATE,
  },
  {
    id: 'dbq', abbr: 'DBQ', name: 'Document-Based Question', category: 'history', icon: '📜',
    desc: 'Argue from seven primary-source documents plus your outside knowledge.',
    courses: ['apush', 'apwh', 'apeh'], minutes: 60, points: 7, stimulus: 'documents',
    note: 'Includes the 15-minute reading period.',
    rubric: HISTORY_DBQ_RUBRIC, template: DBQ_TEMPLATE,
  },
  {
    id: 'saq', abbr: 'SAQ', name: 'Short Answer Question', category: 'history', icon: '⚡',
    desc: 'Three quick, precise parts — identify, describe, explain.',
    courses: ['apush', 'apwh', 'apeh'], minutes: 13, points: 3, stimulus: 'optional',
    note: 'Exam gives 40 minutes for 3 SAQs (~13 min each).',
    variants: {
      '*': [
        { id: 'secondary', name: 'Secondary source (historian excerpt)' },
        { id: 'primary', name: 'Primary source (document or image description)' },
        { id: 'nostim', name: 'No stimulus' },
      ],
    },
    rubric: SAQ_RUBRIC, template: SAQ_TEMPLATE,
  },
  {
    id: 'aaq', abbr: 'AAQ', name: 'Article Analysis Question', category: 'social', icon: '🔬',
    desc: 'Dissect a psychology research study: method, variables, ethics, generalizability.',
    courses: ['appsych'], minutes: 25, points: 7, stimulus: 'article',
    rubric: AAQ_RUBRIC, template: AAQ_TEMPLATE,
  },
  {
    id: 'ebq', abbr: 'EBQ', name: 'Evidence-Based Question', category: 'social', icon: '🧠',
    desc: 'Make a claim and defend it with evidence from three research sources.',
    courses: ['appsych'], minutes: 45, points: 7, stimulus: 'sources',
    rubric: EBQ_RUBRIC, template: EBQ_TEMPLATE,
  },
  {
    id: 'gov-arg', abbr: 'ARG', name: 'Political Argument Essay', category: 'social', icon: '🏛️',
    desc: 'Defend a claim with foundational documents and course concepts.',
    courses: ['apgov', 'compgov'], minutes: 40, points: 6, stimulus: 'none',
    overrides: { compgov: { points: 5 } },
    rubric: GOV_ARG_RUBRIC, template: GOV_ARG_TEMPLATE,
  },
  {
    id: 'gov-concept', abbr: 'CA', name: 'Concept Application', category: 'social', icon: '🧩',
    desc: 'Apply political concepts to a real-world scenario.',
    courses: ['apgov', 'compgov'], minutes: 20, points: 3, stimulus: 'scenario',
    overrides: { compgov: { minutes: 10, points: 4, label: 'Conceptual Analysis' } },
    rubric: GENERIC_FRQ_RUBRIC, template: PARTS_TEMPLATE(),
  },
  {
    id: 'gov-quant', abbr: 'QA', name: 'Quantitative Analysis', category: 'social', icon: '📊',
    desc: 'Read a chart or table, find trends and connect them to political principles.',
    courses: ['apgov', 'compgov'], minutes: 20, points: 4, stimulus: 'data',
    overrides: { compgov: { points: 5 } },
    rubric: GENERIC_FRQ_RUBRIC, template: PARTS_TEMPLATE([{ title: 'Part D', tip: 'Connect the data to a political principle, institution, or behavior.', starter: 'D) ' }]),
  },
  {
    id: 'gov-scotus', abbr: 'SC', name: 'SCOTUS / Comparative Analysis', category: 'social', icon: '⚖️',
    desc: 'Compare a required Supreme Court case to a new one — or compare two countries.',
    courses: ['apgov', 'compgov'], minutes: 20, points: 4, stimulus: 'scenario',
    overrides: { compgov: { points: 5, label: 'Comparative Analysis' } },
    rubric: GENERIC_FRQ_RUBRIC, template: PARTS_TEMPLATE(),
  },
  {
    id: 'hug', abbr: 'FRQ', name: 'Human Geography FRQ', category: 'social', icon: '🌍',
    desc: 'Seven-part geography FRQs with maps, data or images.',
    courses: ['aphug'], minutes: 25, points: 7, stimulus: 'optional',
    variants: { '*': [
      { id: 'nostim', name: 'No stimulus' },
      { id: 'one', name: 'One stimulus (map, chart, or image)' },
      { id: 'two', name: 'Two stimuli' },
    ] },
    rubric: GENERIC_FRQ_RUBRIC,
    template: PARTS_TEMPLATE([
      { title: 'Parts D–G', tip: 'Keep labeling. Use scale (local/regional/global) and geographic vocabulary.', starter: 'D) ' },
    ]),
  },
  {
    id: 'econ', abbr: 'FRQ', name: 'Economics FRQ', category: 'social', icon: '💹',
    desc: 'Graphs, shifts and policy — long and short free-response questions.',
    courses: ['apmacro', 'apmicro'], minutes: 30, points: 10, stimulus: 'optional',
    variants: { '*': [
      { id: 'long', name: 'Long FRQ (10 pts)', minutes: 30, points: 10 },
      { id: 'short', name: 'Short FRQ (5 pts)', minutes: 15, points: 5 },
    ] },
    note: 'Describe graphs in words: label axes, curves, equilibrium and shifts.',
    rubric: GENERIC_FRQ_RUBRIC,
    template: PARTS_TEMPLATE([
      { title: 'Graphs in words', tip: 'Since you can\'t draw here: name the graph, label axes, describe each curve & shift and the new equilibrium.', starter: 'Graph: [name]. X-axis: …, Y-axis: …. ' },
    ]),
  },
  {
    id: 'rhetorical', abbr: 'RA', name: 'Rhetorical Analysis Essay', category: 'english', icon: '🎙️',
    desc: 'Analyze how a writer\'s choices achieve their purpose.',
    courses: ['aplang'], minutes: 40, points: 6, stimulus: 'passage',
    rubric: LANG_RUBRIC('Rhetorical Analysis'), template: LANG_TEMPLATE.rhetorical,
  },
  {
    id: 'synthesis', abbr: 'SYN', name: 'Synthesis Essay', category: 'english', icon: '🧵',
    desc: 'Take a position using at least three of six or seven sources.',
    courses: ['aplang'], minutes: 55, points: 6, stimulus: 'sources',
    note: 'Includes the 15-minute reading period.',
    rubric: LANG_RUBRIC('Synthesis'), template: LANG_TEMPLATE.synthesis,
  },
  {
    id: 'lang-arg', abbr: 'ARG', name: 'Argument Essay', category: 'english', icon: '🔥',
    desc: 'Develop a position on an issue using your own evidence.',
    courses: ['aplang'], minutes: 40, points: 6, stimulus: 'none',
    rubric: LANG_RUBRIC('Argument'), template: LANG_TEMPLATE.argument,
  },
  {
    id: 'poetry', abbr: 'Q1', name: 'Poetry Analysis', category: 'english', icon: '🌙',
    desc: 'Interpret a poem\'s complexity through its literary techniques.',
    courses: ['aplit'], minutes: 40, points: 6, stimulus: 'passage',
    rubric: LIT_RUBRIC('Poetry Analysis'), template: LANG_TEMPLATE.lit,
  },
  {
    id: 'prose', abbr: 'Q2', name: 'Prose Fiction Analysis', category: 'english', icon: '📖',
    desc: 'Analyze characterization, narration and meaning in a prose passage.',
    courses: ['aplit'], minutes: 40, points: 6, stimulus: 'passage',
    rubric: LIT_RUBRIC('Prose Fiction Analysis'), template: LANG_TEMPLATE.lit,
  },
  {
    id: 'lit-arg', abbr: 'Q3', name: 'Literary Argument', category: 'english', icon: '🗝️',
    desc: 'Argue about a theme using a novel or play of your choice.',
    courses: ['aplit'], minutes: 40, points: 6, stimulus: 'none',
    rubric: LIT_RUBRIC('Literary Argument'), template: LANG_TEMPLATE.lit,
  },
  {
    id: 'science', abbr: 'FRQ', name: 'Science FRQ', category: 'stem', icon: '🧪',
    desc: 'Experimental design, data analysis and conceptual explanations.',
    courses: ['apbio', 'apchem', 'apes', 'apphys1'], minutes: 25, points: 10, stimulus: 'optional',
    variants: {
      apbio: [
        { id: 'exp', name: 'Interpreting & Evaluating Experimental Results', minutes: 25, points: 9 },
        { id: 'graph', name: 'Experimental Results with Graphing', minutes: 25, points: 9 },
        { id: 'invest', name: 'Scientific Investigation', minutes: 10, points: 4 },
        { id: 'concept', name: 'Conceptual Analysis', minutes: 10, points: 4 },
        { id: 'model', name: 'Analyze Model or Visual Representation', minutes: 10, points: 4 },
        { id: 'data', name: 'Analyze Data', minutes: 10, points: 4 },
      ],
      apchem: [
        { id: 'long', name: 'Long FRQ (multi-part)', minutes: 23, points: 10 },
        { id: 'short', name: 'Short FRQ', minutes: 9, points: 4 },
      ],
      apes: [
        { id: 'design', name: 'Design an Investigation', minutes: 23, points: 10 },
        { id: 'problem', name: 'Analyze a Problem & Propose a Solution', minutes: 23, points: 10 },
        { id: 'calc', name: 'Analyze a Problem & Propose a Solution (with Calculations)', minutes: 23, points: 10 },
      ],
      apphys1: [
        { id: 'mr', name: 'Mathematical Routines', minutes: 25, points: 10 },
        { id: 'tbr', name: 'Translation Between Representations', minutes: 25, points: 12 },
        { id: 'lab', name: 'Experimental Design and Analysis', minutes: 25, points: 10 },
        { id: 'qqt', name: 'Qualitative/Quantitative Translation', minutes: 25, points: 8 },
      ],
    },
    note: 'Type equations in plain text (e.g. F = ma, x^2, sqrt(…)).',
    rubric: GENERIC_FRQ_RUBRIC, template: PARTS_TEMPLATE([{ title: 'Show your work', tip: 'Write the equation, substitute with units, then the answer with units and sig figs.', starter: '' }]),
  },
  {
    id: 'math', abbr: 'FRQ', name: 'Math & Statistics FRQ', category: 'stem', icon: '∑',
    desc: 'Calculus and statistics free response with justification.',
    courses: ['apcalcab', 'apstats'], minutes: 15, points: 9, stimulus: 'optional',
    variants: {
      apcalcab: [
        { id: 'calc', name: 'Part A (calculator active)', minutes: 15, points: 9 },
        { id: 'nocalc', name: 'Part B (no calculator)', minutes: 15, points: 9 },
      ],
      apstats: [
        { id: 'std', name: 'Standard FRQ (Q1–5)', minutes: 12, points: 4 },
        { id: 'invest', name: 'Investigative Task (Q6)', minutes: 25, points: 4 },
      ],
    },
    note: 'Type math in plain text: f\'(x), ∫ from 0 to 3 of …, x̄, p̂ etc.',
    rubric: GENERIC_FRQ_RUBRIC, template: PARTS_TEMPLATE([{ title: 'Justify', tip: 'Calculus: cite the theorem (IVT, MVT, FTC) and check hypotheses. Stats: state conditions and conclude in context.', starter: '' }]),
  },
  {
    id: 'csa', abbr: 'FRQ', name: 'Computer Science A FRQ', category: 'stem', icon: '💻',
    desc: 'Write Java methods and classes to spec.',
    courses: ['apcsa'], minutes: 22, points: 9, stimulus: 'code',
    variants: { apcsa: [
      { id: 'methods', name: 'Methods and Control Structures' },
      { id: 'class', name: 'Class Design' },
      { id: 'arraylist', name: 'Data Analysis with ArrayList' },
      { id: 'array2d', name: '2D Array' },
    ] },
    rubric: GENERIC_FRQ_RUBRIC,
    template: [
      { title: 'Read the method header', tip: 'Match the exact signature and return type. Use the provided helper methods.', starter: '' },
      { title: 'Part (a)', tip: 'Write only the requested method. Watch loop bounds and off-by-one errors.', starter: '// Part (a)\npublic ' },
      { title: 'Part (b)', tip: 'Reuse your Part (a) method if allowed — you get credit even if (a) is wrong.', starter: '// Part (b)\npublic ' },
    ],
  },
];

export function getSection(id) { return SECTIONS.find((s) => s.id === id); }

export function getVariants(section, courseId) {
  if (!section.variants) return [];
  return section.variants[courseId] || section.variants['*'] || [];
}

// Effective timing/points/label for a section + course + variant
export function resolveSpec(sectionId, courseId, variantId) {
  const s = getSection(sectionId);
  if (!s) return null;
  const o = (s.overrides && s.overrides[courseId]) || {};
  const v = getVariants(s, courseId).find((x) => x.id === variantId) || {};
  return {
    label: o.label || s.name,
    minutes: v.minutes || o.minutes || s.minutes,
    points: v.points || o.points || s.points,
    variantName: v.name || null,
  };
}
