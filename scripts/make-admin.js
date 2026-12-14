// npm run make-admin -- you@example.com           (grant admin)
// npm run make-admin -- you@example.com --remove  (take it away)
// The account must already exist (sign up in the app first). Admins can open /admin.
import { openDb, findUserByEmail, args, fail } from './_cli.js';

const a = args();
const email = a._[0];
if (!email) fail('Usage: npm run make-admin -- user@email.com [--remove]');
const db = await openDb();
const user = await findUserByEmail(db, email);
if (!user) { await db.close(); fail(`No account with email ${email}. Sign up in the app first, then run this again.`); }
const on = !a.remove;
await db.query('UPDATE users SET is_admin = $2 WHERE id = $1', [user.id, on]);
await db.query(
  'INSERT INTO admin_audit (admin_id, admin_email, action, target_user_id, details) VALUES (NULL, $1, $2, $3, $4)',
  ['cli', on ? 'make_admin' : 'remove_admin', user.id, '{}'],
);
console.log(`${user.email} is ${on ? 'now an admin. Log in and open /admin.' : 'no longer an admin.'}`);
await db.close();
