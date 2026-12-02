# FRQ Studio

AP free-response practice with instant AI grading on the official College Board rubrics.

- **Sections by question type:** LEQ, DBQ, SAQ (History) · AAQ, EBQ (Psych) · Gov Argument, Concept Application, Quantitative Analysis, SCOTUS/Comparative · HuG and Econ FRQs · Rhetorical Analysis, Synthesis, Argument (Lang) · Poetry, Prose, Literary Argument (Lit) · Science, Math/Stats and CSA FRQs.
- **Pick a class and unit** (or "any"), optionally type a **topic**, and choose **Past AP exam**, **AI original**, or **Surprise me**.
- **Guided mode:** structure template with "insert starter" buttons, prompt-specific hints (hidden until you reveal them), and the rubric beside the editor. **Normal mode:** just the prompt and the clock.
- **Real exam timing**, with a countdown ring, a time's-up prompt, and tracked overtime. Drafts autosave.
- **Instant grading** streamed live: score, criterion-by-criterion rubric breakdown, strengths and next steps, **highlighted and underlined annotations** on your original, a **word-level diff** of your original against an upgraded version, and the clean upgraded essay.
- **Accounts or guest mode.** Logged-in history is stored in Postgres. Guest history stays in the browser and moves into the account automatically when the guest signs up.

## Run locally

```bash
npm install
cp .env.example .env   # add ANTHROPIC_API_KEY (optional; without it you get demo mode)
node --env-file=.env server.js
```

Open http://localhost:3000.

## Deploy on Render

1. Push this folder to a GitHub repo.
2. In Render: **New + → Blueprint** → select the repo. `render.yaml` creates:
   - a **Node web service** (`npm ci` / `npm start`)
   - a **free Postgres database**, which is wired to `DATABASE_URL` automatically
   - a random `JWT_SECRET`
3. When Render asks for `ANTHROPIC_API_KEY`, paste a key from https://console.anthropic.com → API Keys (add a few dollars of credit first).
4. Deploy. Health check: `/api/health`.

**Notes**
- Render's free Postgres expires after a set period (see Render's docs). For long-term free storage, create a free Postgres on **Neon** or **Supabase**, then set its connection string as `DATABASE_URL` on the web service (and remove the `databases:` block from `render.yaml`).
- Free web services sleep when idle, so the first request after a while can take up to a minute.
- Without `DATABASE_URL`, data is written to `data/db.json`, which Render wipes on every deploy or restart.

## How the AI works

`server/ai.js` calls the Claude API (`@anthropic-ai/sdk`, model `claude-opus-5-5`) with **structured JSON outputs**:

- **Generate:** builds an exam-accurate prompt plus stimulus (DBQ documents, AAQ study, EBQ and Synthesis sources, passages, data tables, code), hidden scoring guidelines, and guided-mode hints. Past-exam prompts are recalled from released College Board FRQs. If the model can't recall one accurately, it writes an original and labels it that way.
- **Grade:** scores against the official rubric plus the prompt-specific guidelines, then returns annotations (exact quotes, which the browser highlights), and a revision that keeps your wording so the diff stays readable. Output streams to the browser, so the score appears as soon as it's decided.
- Server-side refusal fallbacks are on (`fallbacks: "default"`); turn them off with `AI_FALLBACKS=off`.
- Rate limits per user/IP protect your API credits (`GENERATE_LIMIT_PER_HOUR`, `GRADE_LIMIT_PER_HOUR`).

Approximate cost per graded essay (one generate call plus one grade call) is a few cents at Opus 5.5 pricing ($4 / $20 per million input/output tokens). `AI_GRADE_EFFORT` trades speed against thoroughness.

## Project layout

```
server.js            Express app: auth, generate, grade (NDJSON stream), history, static files
server/ai.js         Claude prompts, JSON schemas, streaming
server/db.js         Postgres store (or JSON-file fallback)
server/mock.js       Demo responses when no API key is set
public/index.html    App shell + animated backdrop
public/css/styles.css
public/js/data.js    Courses, units, question types, rubrics, guided templates (shared with server)
public/js/app.js     SPA: router, views, timer, grading stream, history, auth
public/js/util.js    Diff engine, annotation highlighter, toasts, confetti
```
