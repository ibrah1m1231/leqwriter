import './server/env.js';
import crypto from 'node:crypto';
import { createDb } from './server/db.js';
import { migrate } from './server/migrate.js';
import { createApp } from './server/app.js';
import { aiInfo } from './server/ai.js';
import { activeProvider } from './server/payments/index.js';

const PORT = process.env.PORT || 3000;
let JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  JWT_SECRET = crypto.randomBytes(32).toString('hex');
  console.warn('[auth] JWT_SECRET not set — using a random secret; users will be logged out when the server restarts.');
}

const db = await createDb();
await migrate(db, { log: (m) => console.log(`[migrate] ${m}`) });
const app = createApp({ db, jwtSecret: JWT_SECRET });

app.listen(PORT, () => {
  console.log(`FRQ Studio running on http://localhost:${PORT}`);
  console.log(`AI: ${aiInfo.mode === 'server' ? `server (${aiInfo.model})` : aiInfo.mode === 'mock' ? 'mock (MOCK_AI=on)' : 'NOT CONFIGURED — set ANTHROPIC_API_KEY (or MOCK_AI=on for local testing)'} · db: ${db.kind} · payments: ${activeProvider()}`);
});
