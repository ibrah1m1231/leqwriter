// Account-level operations shared by the user API, the admin API and CLI scripts.

/** Hard-deletes a user and all of their data. Shared by self-service deletion and the admin action. */
export async function deleteUserData(db, userId) {
  await db.tx(async (q) => {
    await q.query('DELETE FROM attempts WHERE user_id = $1', [userId]);
    await q.query('DELETE FROM usage_ledger WHERE user_id = $1', [userId]);
    await q.query('DELETE FROM events WHERE user_id = $1', [userId]);
    await q.query('DELETE FROM payments WHERE user_id = $1', [userId]);
    await q.query("UPDATE events SET meta = meta - 'referredUserId' WHERE meta->>'referredUserId' = $1", [userId]);
    await q.query('DELETE FROM users WHERE id = $1', [userId]);
  });
}
