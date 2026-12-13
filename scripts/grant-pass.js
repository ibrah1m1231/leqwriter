// npm run grant-pass -- student@example.com [--amount 24.99] [--note "paid by Venmo"]
// npm run grant-pass -- student@example.com --revoke
// Grants (or revokes) the Season Pass by hand. --amount records an off-platform sale so revenue stats stay right.
import { openDb, findUserByEmail, args, fail } from './_cli.js';
import { grantPass, revokePass } from '../server/billing.js';
import { config } from '../server/config.js';

const a = args();
const email = a._[0];
if (!email) fail('Usage: npm run grant-pass -- user@email.com [--amount 24.99] [--note "..."] [--revoke]');
const note = typeof a.note === 'string' ? a.note : '';
const db = await openDb();
const user = await findUserByEmail(db, email);
if (!user) { await db.close(); fail(`No account with email ${email}. They need to sign up first.`); }
if (a.revoke) {
  await revokePass(db, user.id, { by: 'cli', reason: note });
  console.log(`Revoked the pass for ${user.email}. They are on the free plan now.`);
} else {
  const amountCents = a.amount ? Math.round(Number(a.amount) * 100) : 0;
  if (!Number.isFinite(amountCents) || amountCents < 0) { await db.close(); fail('--amount must be a dollar amount like 24.99'); }
  await grantPass(db, user.id, { amountCents, note, by: 'cli' });
  console.log(`Granted ${config.passName} to ${user.email} until ${config.passExpiresAt.toISOString()}${amountCents ? ` (recorded $${(amountCents / 100).toFixed(2)})` : ''}.`);
}
await db.close();
