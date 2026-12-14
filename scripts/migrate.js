// npm run migrate — creates/updates tables. Safe to run any number of times (the server also runs it on start).
import '../server/env.js';
import { createDb } from '../server/db.js';
import { migrate } from '../server/migrate.js';

const db = await createDb();
await migrate(db, { log: (m) => console.log(`[migrate] ${m}`) });
console.log(`Migration complete (${db.kind}).`);
await db.close();
