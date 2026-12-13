// Practice guides, rendered at /guides/<slug> by server/pages.js with the shared layout.
// Body HTML is written here by us (trusted, static). Product facts come from config via facts(), so the
// guides can't drift from the pricing/refund/age rules. Keep claims honest: no "instant", no guarantees,
// no score-improvement promises, no testimonials or stats, and no rating/review markup.
// Rubric wording is paraphrased from our grader pages (server/seo.js); check it against the current
// College Board Course and Exam Description (CED) each exam year.
import { config } from './config.js';

export function facts() {
  return {
    free: config.freeGradings,
    price: `$${(config.passPriceCents / 100).toFixed(2)}`,
    pass: config.passName,
    cap: config.passDailyCap,
    weekCap: config.passWeeklyCap,
    expires: config.passExpiresAt.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/Los_Angeles' }),
    refundDays: config.refundDays,
    refundMax: config.refundMaxGradings,
  };
}

const ESTIMATE_NOTE = 'This guide paraphrases College Board-style scoring. Always check the current rubric in your course’s Course and Exam Description, and treat any practice score, including ours, as an estimate, not an official AP score. FRQ Studio isn’t affiliated with College Board.';

function tryIt({ grader, abbr, what }) {
  const f = facts();
  return `<p>Self-check with the rubric rows above, trade essays with a classmate, or ask your teacher. You can also try <a href="/${grader}">FRQ Studio’s ${abbr} grader</a>: ${what} Every account gets <b>${f.free} free gradings</b>, no card needed (<a href="/app" data-app-link>start here</a>). Scores are AI practice estimates on College Board-style rubrics, not official AP scores, and FRQ Studio isn’t affiliated with College Board.</p>`;
}

export function pricingNote() {
  const f = facts();
  return `<p>Want more than ${f.free} gradings? The <a href="/#pricing">${f.pass}</a> is ${f.price} once, not a subscription, with up to ${f.cap} gradings a day and ${f.weekCap} a week through ${f.expires}. Full refund within ${f.refundDays} days if you’ve used ${f.refundMax} or fewer gradings (<a href="/refund">refund policy</a>). For ages 13+; if you’re under 18, a parent or guardian must make or approve the purchase.</p>`;
}

export const GUIDES = [
  {
    slug: 'ap-dbq-practice',
    grader: 'dbq-grader',
    abbr: 'DBQ',
    title: 'How to Practice the AP DBQ: Rubric, Mistakes, Timed Drills',
    description: 'Practice the AP History DBQ point by point: what each of the 7 rubric points asks for, the mistakes that cost the most, and a 60-minute practice plan.',
    eyebrow: 'Guide · APUSH · AP World · AP Euro',
    h1: 'How to practice the AP DBQ, one rubric point at a time',
    intro: '<p>The Document-Based Question is usually the biggest single piece of the AP U.S. History, AP World History and AP European History exams. It feels huge because you’re juggling a prompt, a stack of documents and a clock. But it’s scored on a short, predictable rubric, and most lost points come from the same handful of habits. If you practice against the rubric instead of just “writing more DBQs”, you improve faster.</p>',
    sections: [
      ['What the DBQ is actually scoring (7 points, 4 rows)', `
<p>The DBQ is scored out of <b>7 points</b> across four rows:</p>
<ul>
<li><b>Thesis / claim (1 point):</b> a historically defensible claim that answers the prompt and sets up a line of reasoning.</li>
<li><b>Contextualization (1 point):</b> broader historical context, before, during or after the period, connected to the prompt.</li>
<li><b>Evidence (up to 3 points):</b> describing content from at least three documents earns 1 point; using at least four documents to support an argument earns 2. Evidence from outside the documents earns 1 more.</li>
<li><b>Analysis and reasoning (up to 2 points):</b> explaining why a document’s point of view, purpose, historical situation or audience matters for at least two documents (sourcing), and showing a complex understanding of the topic.</li>
</ul>
<p>Notice what’s missing: there’s no point for length, vocabulary or a perfect conclusion. Every minute should go toward one of these rows.</p>`],
      ['Thesis: the easiest point to secure', `
<p>A thesis earns its point when it takes a position you could defend and hints at <i>why</i>: a line of reasoning. “The Market Revolution changed the economy” restates the prompt. “The Market Revolution reshaped the economy mainly by linking regions through canals and railroads, though its benefits were uneven” makes a claim and maps the argument.</p>
<p>Practice drill: for five prompts, write only the thesis in three minutes each, then check: does it answer the exact question asked, and does it say <i>why</i>?</p>`],
      ['Contextualization: before, during or after, but connected', `
<p>The most common miss is one generic sentence (“America was changing a lot in this period”). Context should describe a specific broader development and then <b>connect it back to the prompt</b> in the same paragraph. Two or three sentences that set the stage, then a sentence that links it to your argument.</p>`],
      ['Evidence: using documents instead of summarizing them', `
<p>Summarizing (“Document 3 says factories employed women”) isn’t the same as <i>using</i> a document (“The mill rules in Document 3 show how factory owners controlled workers’ time, supporting the claim that industrialization changed labor”). To reach the second evidence point, at least four documents need to support your argument, not just appear in it. Then add one specific piece of <b>outside evidence</b>, something not in the documents, tied to your claim.</p>`],
      ['Sourcing and complexity: the two analysis points', `
<p>Sourcing means explaining <b>why</b> a document’s point of view, purpose, historical situation or audience matters to your argument, for at least two documents. Naming the author isn’t enough; say how who wrote it, or why, shapes what it tells you.</p>
<p>Complexity is the hardest point. It usually comes from a sustained argument that weighs multiple causes, explains both continuity and change, considers diverse perspectives, or connects to another period, not a single “however” sentence at the end.</p>`],
      ['A 60-minute practice plan', `
<p>The DBQ section is typically about 60 minutes, including reading time. A simple split for practice:</p>
<ul>
<li><b>Minutes 0–15:</b> read the prompt, read and annotate the documents (note point of view and purpose as you go), outline a thesis and which documents support each body paragraph.</li>
<li><b>Minutes 15–55:</b> write. Thesis and context first, then body paragraphs that each use documents plus sourcing.</li>
<li><b>Minutes 55–60:</b> re-read your thesis and check that each rubric row is covered at least once.</li>
</ul>
<p>Do your first few practice DBQs untimed and focus on the rubric. Then switch to the clock.</p>`],
      ['How to check your practice DBQ', () => tryIt({ grader: 'dbq-grader', abbr: 'DBQ', what: 'it generates a practice document set, times you, and scores each rubric row with the reason you did or didn’t earn it, plus notes on your own sentences.' })],
    ],
  },
  {
    slug: 'ap-leq-practice',
    grader: 'leq-grader',
    abbr: 'LEQ',
    title: 'AP LEQ Practice: The 6-Point Rubric and How to Hit Each Row',
    description: 'How the AP History Long Essay Question is scored on 6 points, why students miss the analysis points, and a 40-minute plan for practicing LEQs.',
    eyebrow: 'Guide · APUSH · AP World · AP Euro',
    h1: 'AP LEQ practice: how to earn each of the 6 points',
    intro: '<p>The Long Essay Question asks you to build an argument from your own knowledge, with no documents to lean on. You choose one of the prompts offered, each built around a historical reasoning skill: comparison, causation, or continuity and change over time (CCOT). It’s scored on <b>6 points</b>, and the thesis and context points are the most reachable.</p>',
    sections: [
      ['The 6-point rubric, row by row', `
<ul>
<li><b>Thesis / claim (1 point):</b> a defensible claim with a line of reasoning that responds to the prompt.</li>
<li><b>Contextualization (1 point):</b> relevant broader context connected to the topic of the prompt.</li>
<li><b>Evidence (up to 2 points):</b> specific, relevant examples earn 1 point; using them to support an argument earns 2.</li>
<li><b>Analysis and reasoning (up to 2 points):</b> using the reasoning skill in the prompt to frame the argument earns 1 point; showing a complex understanding earns the second.</li>
</ul>`],
      ['Match the reasoning skill: comparison, causation, CCOT', `
<p>Many LEQs lose the first analysis point because the essay describes the topic instead of doing the skill the prompt asks for.</p>
<ul>
<li><b>Comparison:</b> say how things were similar and/or different, and why.</li>
<li><b>Causation:</b> explain how specific causes led to effects (or vice versa), not just list them.</li>
<li><b>CCOT:</b> say what changed and what stayed the same, and explain why.</li>
</ul>
<p>Write the skill into your thesis: “Although X stayed the same, Y changed because…”.</p>`],
      ['Evidence that does work', `
<p>“The Erie Canal, the Lowell mills and the telegraph” is a list. To earn the second evidence point, each example needs to be <b>tied to your claim</b>: what it shows, and why it supports your argument. Two well-used, specific examples beat six named ones.</p>`],
      ['The complexity point, realistically', `
<p>Complexity is the point most students don’t earn, and that’s normal. It comes from an argument that holds up throughout: weighing which cause mattered most, explaining both change and continuity, bringing in multiple perspectives, or connecting to another time period. A single “however” sentence tacked on at the end usually isn’t enough. Aim for the first five points consistently; treat complexity as a bonus you build toward.</p>`],
      ['A 40-minute LEQ plan', `
<p>The suggested time for the LEQ is about 40 minutes.</p>
<ul>
<li><b>Minutes 0–5:</b> choose the prompt you have the most specific evidence for; jot a thesis and 2–3 examples per body paragraph.</li>
<li><b>Minutes 5–35:</b> write context → thesis → two or three body paragraphs, each with evidence explained through the prompt’s reasoning skill.</li>
<li><b>Minutes 35–40:</b> check thesis, context and that every example is connected to your claim.</li>
</ul>`],
      ['Getting feedback on practice LEQs', () => tryIt({ grader: 'leq-grader', abbr: 'LEQ', what: 'it gives you prompts by period and type, a 40-minute timer, and a 6-point score with notes on your own sentences, plus an upgraded rewrite that keeps your words where they work. Guided mode adds a structure template while you learn.' })],
    ],
  },
  {
    slug: 'ap-saq-practice',
    grader: 'saq-grader',
    abbr: 'SAQ',
    title: 'AP SAQ Practice: How to Earn All 3 Points in 13 Minutes',
    description: 'Short Answer Questions reward precision, not length. How the AP History SAQ is scored, what identify, describe and explain mean, and how to practice.',
    eyebrow: 'Guide · APUSH · AP World · AP Euro',
    h1: 'AP SAQ practice: earn all 3 points by answering the verb',
    intro: '<p>Short Answer Questions are the fastest points on the AP History exams if you’re precise. Each SAQ has <b>three parts, (a), (b) and (c), worth 1 point each</b>, and there’s roughly 13 minutes per SAQ. Length doesn’t earn points; directly doing what the task verb asks does.</p>',
    sections: [
      ['How the SAQ is scored', `
<p>Each part is scored on its own: 1 point if it does the task accurately with specific historical content, 0 if it doesn’t. A brilliant part (a) can’t rescue a missed part (b). Label your answers (a), (b), (c) so the reader finds each one.</p>`],
      ['The task verbs: identify, describe, explain', `
<ul>
<li><b>Identify:</b> name a specific, accurate thing. One sentence.</li>
<li><b>Describe:</b> give the relevant characteristics, going one step past naming it.</li>
<li><b>Explain:</b> say <b>how or why</b>, the cause, effect or significance, using specific evidence.</li>
</ul>
<p>The most common lost point is answering “describe” when the part says “explain”: you said <i>what</i>, but not <i>how or why</i>.</p>`],
      ['A simple answer pattern for each part', `
<ol>
<li><b>Answer the verb in the first sentence</b> (no warm-up context).</li>
<li><b>Add one specific piece of evidence</b> (a named event, law, person, date range, document detail).</li>
<li><b>For “explain”, add a “because…” or “which led to…” sentence.</b></li>
</ol>
<p>Two or three sentences per part is usually plenty.</p>`],
      ['Stimulus vs no-stimulus SAQs', `
<p>Some SAQs give you a secondary source (a historian’s argument) or a primary source; some have no stimulus. With a source, part (a) often asks about the source’s argument or content, and later parts ask for evidence <b>beyond</b> it. Read the stem carefully: if it says “other than the excerpt”, evidence from the excerpt won’t count.</p>`],
      ['Common ways to lose the point', `
<ul>
<li>A paragraph of context that never directly answers the task.</li>
<li>Evidence from the wrong time period, or too general (“people protested”).</li>
<li>Answering a different question than the one asked (common with secondary sources).</li>
<li>Describing when the part asks you to explain.</li>
</ul>`],
      ['How to practice SAQs efficiently', () => `<p>SAQs are perfect for short study breaks: one takes about 13 minutes. Do one a day, timed, and check each part against the verb.</p>`
        + tryIt({ grader: 'saq-grader', abbr: 'SAQ', what: 'it gives you practice SAQs with a secondary source, a primary source or no stimulus, scores parts (a), (b) and (c) separately with the reason for each, and gives tips on the task verbs applied to your own answers.' })],
    ],
  },
];

export const guideForGrader = (graderSlug) => GUIDES.find((g) => g.grader === graderSlug) || null;

export function guideBody(g) {
  const others = GUIDES.filter((x) => x !== g);
  return `
<article class="s-section s-narrow s-legal s-guide">
  <p class="s-eyebrow">${g.eyebrow}</p>
  <h1>${g.h1}</h1>
  ${g.intro}
  <p class="s-note s-guide-note">${ESTIMATE_NOTE}</p>
  ${g.sections.map(([h2, html]) => `<h2>${h2}</h2>${typeof html === 'function' ? html() : html}`).join('\n')}
  <div class="s-card s-cta-card">
    <h3>Practice one ${g.abbr} today and see which rubric points you’re missing.</h3>
    <a class="s-btn" href="/${g.grader}">Try the ${g.abbr} grader</a>
    ${pricingNote()}
  </div>
  <p class="s-guide-related">More guides: ${others.map((o) => `<a href="/guides/${o.slug}">${o.abbr} practice guide</a>`).join(' · ')}</p>
</article>`;
}
