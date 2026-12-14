# FRQ Studio — context for Claude

Read this vault before making product decisions: start with `00 - Start Here.md`, then `01 - Product.md`, `02 - Decisions.md`, `03 - Roadmap.md`.

Key facts:
- AP FRQ practice app, AI grading on College Board-style rubrics. Not affiliated with College Board; scores are estimates; never claim guaranteed scores.
- Pricing: Free = 3 gradings total. Season Pass = $24.99 one-time through May 31, 2027, fair-use caps of 10 gradings/day, 40 per rolling 7 days and 250 per Pass (season); bonus gradings count toward the 250.
- Payments: Polar (merchant of record) with manual-grant fallback. Plan checks are always server-side.
- Stack: Node/Express, PostgreSQL, JWT auth, Anthropic SDK, Render.
- Never commit secrets. Never put API keys or user data in this vault.
- When you make a significant product/technical decision, append it to `02 - Decisions.md` with date + reasoning.
- Founder is a student: prefer low-cost, simple solutions over enterprise patterns.
