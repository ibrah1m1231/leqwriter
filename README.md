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
npm start
```

No API key is needed. Optional settings are listed in `.env.example`.

Open http://localhost:3000.

## Deploy on Render

1. Push this folder to a GitHub repo.
2. In Render: **New + → Blueprint** → select the repo. `render.yaml` creates:
   - a **Node web service** (`npm ci` / `npm start`)
   - a **free Postgres database**, which is wired to `DATABASE_URL` automatically
   - a random `JWT_SECRET`
3. Deploy. No API key is needed. Health check: `/api/health`.

**Notes**
- Render's free Postgres expires after a set period (see Render's docs). For long-term free storage, create a free Postgres on **Neon** or **Supabase**, then set its connection string as `DATABASE_URL` on the web service (and remove the `databases:` block from `render.yaml`).
- Free web services sleep when idle, so the first request after a while can take up to a minute.
- Without `DATABASE_URL`, data is written to `data/db.json`, which Render wipes on every deploy or restart.

## How the AI works (no API key)

By default the AI runs **in the visitor's browser** through [Puter.js](https://puter.com), a free "user-pays" AI service:

- The first time someone generates a prompt, the site asks them to **connect the free AI**. That's a one-click Puter sign-in or sign-up popup, and it happens once per browser.
- AI usage counts against **that visitor's free Puter allowance**, so you need no API key and pay nothing.
- `public/js/ai-browser.js` tries Claude models first (`claude-sonnet-4-5`, `claude-sonnet-4`, `claude-3-7-sonnet`), then `gpt-4o`, then Puter's default model, and remembers whichever works. Edit `MODELS` there to change the order.
- Results are saved to the visitor's account through `POST /api/attempts`, or to the browser in guest mode.

What the AI does (prompt builders and schemas live in `public/js/prompts.js`):

- **Generate:** writes an exam-accurate prompt plus stimulus (DBQ documents, AAQ study, EBQ and Synthesis sources, passages, data tables, code), hidden scoring guidelines, and guided-mode hints. Past-exam prompts are recalled from released College Board FRQs. If the model can't recall one accurately, it writes an original and labels it that way.
- **Grade:** scores against the official rubric plus the prompt-specific guidelines, then returns annotations (exact quotes, which the browser highlights), and a revision that keeps your wording so the diff stays readable. Output streams in, so the score appears as soon as it's decided.

**Optional server mode:** if you set `ANTHROPIC_API_KEY` on the server, the AI runs there instead (Claude Opus 5.5 with structured outputs and per-user rate limits), and visitors don't need a Puter account.

## Project layout

```
server.js            Express app: auth, generate, grade (NDJSON stream), history, static files
server/ai.js         Optional server-side AI (only with ANTHROPIC_API_KEY)
server/db.js         Postgres store (or JSON-file fallback)
server/mock.js       Placeholder AI for UI development (MOCK_AI=on)
public/index.html    App shell + animated backdrop
public/css/styles.css
public/js/ai-browser.js  Free in-browser AI via Puter.js (default)
public/js/prompts.js Prompt builders, schemas, output validation (shared)
public/js/data.js    Courses, units, question types, rubrics, guided templates (shared with server)
public/js/app.js     SPA: router, views, timer, grading stream, history, auth
public/js/util.js    Diff engine, annotation highlighter, toasts, confetti
```
