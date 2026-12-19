// Deletes ALL business data (every collection except the user accounts) so the system starts empty and every code (CUST-/LOAN-/RCPT-) starts again at 1.
// It lists the database's own collections instead of using a fixed list, so a collection added later cannot be missed.
// Kept on purpose: `profiles` (the user accounts: nobody is locked out). Optional extra: `settings` (business details, reminder and calendar settings).
const ALWAYS_KEEP = ['profiles']

export async function planReset(db, { keepSettings = false } = {}) {
  const keep = new Set([...ALWAYS_KEEP, ...(keepSettings ? ['settings'] : [])])
  const refs = await db.listCollections()
  const rows = []
  for (const ref of refs.sort((a, b) => a.id.localeCompare(b.id))) {
    const count = (await ref.count().get()).data().count
    rows.push({ name: ref.id, count, keep: keep.has(ref.id) })
  }
  return { rows, keep: [...keep] }
}

export async function executeReset(db, plan) {
  const before = (await db.collection('profiles').count().get()).data().count
  for (const row of plan.rows) {
    if (row.keep || row.count === 0) continue
    await db.recursiveDelete(db.collection(row.name))
  }
  const after = (await db.collection('profiles').count().get()).data().count
  if (after !== before) throw new Error(`The user accounts changed (${before} -> ${after}). Stop and check.`) // cannot happen: profiles is never deleted
  const deleted = plan.rows.filter((r) => !r.keep).reduce((s, r) => s + r.count, 0)
  await db.collection('audit_logs').doc(`aud_reset_${Date.now()}`).create({
    user_id: 'resetBusinessData script', action: 'delete', module: 'maintenance', record_id: null, old_data: { collections: Object.fromEntries(plan.rows.filter((r) => !r.keep).map((r) => [r.name, r.count])) }, new_data: { kept: plan.keep, deleted }, created_at: new Date().toISOString(),
  })
  return { deleted, profiles: after }
}
