// npm run copy-db — copy users + attempts from one Postgres to another (Render → Neon), the no-install
// alternative to pg_dump/pg_restore. Read docs in scripts/lib/copydb.js.
//
//   SOURCE_DATABASE_URL=...  TARGET_DATABASE_URL=...  npm run copy-db            # dry run: counts only, writes nothing
//   SOURCE_DATABASE_URL=...  TARGET_DATABASE_URL=...  npm run copy-db -- --write  # copy, then verify
//
// Set the two variables in your own terminal session (not in .env). This script never prints them,
// does not read .env or DATABASE_URL, and only ever reads the source. Safe to re-run: rows already in
// the target are skipped, so an interrupted copy can simply be run again.
import { createDb } from '../server/db.js';
import { copyDatabase, redact } from './lib/copydb.js';

const argv = process.argv.slice(2);
const write = argv.includes('--write');
const batchArg = argv.find((a) => a.startsWith('--batch='));
const batchSize = batchArg ? Number(batchArg.split('=')[1]) : 200;
const unknown = argv.filter((a) => a !== '--write' && !a.startsWith('--batch='));

const SOURCE = process.env.SOURCE_DATABASE_URL || '';
const TARGET = process.env.TARGET_DATABASE_URL || '';
const say = (m) => console.log(redact(m, [SOURCE, TARGET]));
const stop = (m) => { console.error(redact(m, [SOURCE, TARGET])); process.exit(1); };

if (unknown.length) stop(`Unknown option(s): ${unknown.join(' ')}. Use --write and/or --batch=N.`);
if (!SOURCE || !TARGET) stop('Set SOURCE_DATABASE_URL and TARGET_DATABASE_URL first (values are never printed).');
if (!/^postgres(ql)?:\/\//i.test(SOURCE) || !/^postgres(ql)?:\/\//i.test(TARGET)) stop('Both values must be postgres:// connection strings.');
const sameDb = (() => {
  try {
    const a = new URL(SOURCE); const b = new URL(TARGET);
    return a.hostname === b.hostname && (a.port || '5432') === (b.port || '5432') && a.pathname === b.pathname;
  } catch { return SOURCE === TARGET; }
})();
if (sameDb) stop('Source and target are the same database. Refusing.');

let source, target;
try {
  say(`${write ? 'WRITE mode: copying' : 'Dry run: nothing will be written'} (batch size ${batchSize})`);
  source = await createDb({ url: SOURCE });
  target = await createDb({ url: TARGET });
  const report = await copyDatabase({ source, target, write, batchSize, log: say });
  for (const p of report.problems) say(`problem: ${p}`);
  if (report.refused) process.exitCode = 2;
  else if (write && !report.verified) process.exitCode = 3;
  else say(write ? 'Done. Counts verified.' : 'Dry run done. Re-run with --write to copy.');
} catch (e) {
  console.error(`copy-db failed: ${redact(e?.message || e, [SOURCE, TARGET])}`);
  process.exitCode = 1;
} finally {
  await source?.close().catch(() => {});
  await target?.close().catch(() => {});
}
