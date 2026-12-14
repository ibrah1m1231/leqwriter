// npm run test:pg — runs the whole test suite against a real Postgres instead of the in-memory one.
// Reads TEST_DATABASE_URL from the environment or from .env (only that one variable: the rest of .env,
// such as API keys, is NOT passed to the tests). Each test file works in its own schema named
// frq_test_<random> and drops it at the end, so the database's real tables are never touched.
// Still, point it at a separate Neon branch or database, not at the one your live site uses.
import fs from 'node:fs';
import { parseEnv } from 'node:util';
import { spawn } from 'node:child_process';

let url = process.env.TEST_DATABASE_URL;
if (!url && fs.existsSync('.env')) url = parseEnv(fs.readFileSync('.env', 'utf8')).TEST_DATABASE_URL;
if (!url) {
  console.error('Set TEST_DATABASE_URL (in .env or the shell) to a Postgres connection string, e.g. a Neon branch.');
  process.exit(1);
}
// The tests pin each connection to its own schema with SET search_path, which a transaction-mode pooler
// (Neon's "-pooler" host) does not keep between transactions. Use the direct host instead.
const u = new URL(url);
if (u.hostname.includes('-pooler.')) {
  u.hostname = u.hostname.replace('-pooler.', '.');
  console.log('[test:pg] using the direct (non-pooled) Neon host for the tests');
}
console.log(`[test:pg] running against ${u.hostname}/${u.pathname.slice(1)}`);

const files = fs.readdirSync('test').filter((f) => f.endsWith('.test.js')).map((f) => `test/${f}`);
const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP, TEST_DATABASE_URL: u.toString() };
const child = spawn(process.execPath, ['--test', '--test-concurrency=1', ...files], { stdio: 'inherit', env });
child.on('exit', (code) => process.exit(code ?? 1));
