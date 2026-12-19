// Permanently removes TEST customers (and everything that belongs to them) and puts the code counters back, so the next real customer / loan / receipt
// gets the number it would have had if the test data had never existed. Used once, by the owner, to clear dummy data before go-live.
//
// Safety: only customers whose NAME contains "TEST" can be named (a mistyped code can never remove a real customer), a dry run changes nothing,
// and a counter is only ever lowered to the highest code still in use, never raised.

const COUNTERS = [['customer_code', 'customers', 'customer_code'], ['loan_code', 'loans', 'loan_code'], ['receipt_number', 'receipts', 'receipt_number']]
const chunk = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n))
const suffix = (code) => Number(/(\d+)$/.exec(String(code ?? ''))?.[1] ?? 0)

export async function planPurge(db, codes) {
  if (!codes.length) throw new Error('Name at least one customer code, for example CUST-000002.')
  const customers = []
  for (const code of codes) {
    const snap = await db.collection('customers').where('customer_code', '==', code).get()
    if (snap.size !== 1) throw new Error(`Customer ${code}: expected exactly one match, found ${snap.size}. Nothing was changed.`)
    const d = snap.docs[0]
    if (!/test/i.test(String(d.data().name ?? ''))) throw new Error(`Refusing: customer ${code} is called "${d.data().name}", which does not contain TEST. Only dummy test customers can be removed with this tool.`)
    customers.push({ id: d.id, code, name: d.data().name, ref: d.ref })
  }
  const refs = new Map() // path -> { ref, label }
  const add = (label, ref) => refs.set(ref.path, { label, ref })
  customers.forEach((c) => add('customers', c.ref))
  const loanIds = []
  for (const c of customers) for (const d of (await db.collection('loans').where('customer_id', '==', c.id).get()).docs) { add('loans', d.ref); loanIds.push(d.id) }
  const installmentIds = []
  const collectionIds = []
  for (const id of loanIds) {
    for (const d of (await db.collection('loan_installments').where('loan_id', '==', id).get()).docs) { add('loan_installments', d.ref); installmentIds.push(d.id) }
    for (const d of (await db.collection('collections').where('loan_id', '==', id).get()).docs) { add('collections', d.ref); collectionIds.push(d.id) }
    for (const d of (await db.collection('schedule_revisions').where('loan_id', '==', id).get()).docs) add('schedule_revisions', d.ref)
  }
  // Documents with predictable ids: only the ones that really exist are listed.
  const guesses = [
    ...collectionIds.flatMap((id) => [['receipts', `rcpt_${id}`], ['capital_transactions', `led_${id}`], ['capital_transactions', `rev_${id}`]]),
    ...loanIds.flatMap((id) => [['capital_transactions', `loan_disbursement_${id}`], ['capital_transactions', `loan_disbursement_reversal_${id}`]]),
    ...installmentIds.map((id) => ['reminder_tasks', id]),
  ]
  for (const part of chunk(guesses, 200)) {
    const snaps = await db.getAll(...part.map(([c, id]) => db.collection(c).doc(id)))
    snaps.forEach((s, i) => { if (s.exists) add(part[i][0], s.ref) })
  }
  // The audit trail entries about these exact records (their own history), but nothing else.
  const recordIds = [...customers.map((c) => c.id), ...loanIds, ...installmentIds, ...collectionIds]
  for (const part of chunk(recordIds, 30)) for (const d of (await db.collection('audit_logs').where('record_id', 'in', part).get()).docs) add('audit_logs', d.ref)

  // Counters: back to the highest code that is still in use after the removal.
  const gone = new Set([...refs.keys()])
  const counters = []
  for (const [name, collection, field] of COUNTERS) {
    const cur = (await db.collection('counters').doc(name).get()).data()?.value ?? 0
    const remaining = (await db.collection(collection).get()).docs.filter((d) => !gone.has(d.ref.path)).map((d) => suffix(d.data()[field]))
    const next = Math.min(cur, remaining.length ? Math.max(...remaining) : 0)
    counters.push({ name, current: cur, next })
  }
  const byLabel = {}
  for (const { label } of refs.values()) byLabel[label] = (byLabel[label] ?? 0) + 1
  return { customers: customers.map(({ id, code, name }) => ({ id, code, name })), refs: [...refs.values()].map((r) => r.ref), byLabel, counters }
}

export async function executePurge(db, plan, who = 'maintenance script') {
  for (const part of chunk(plan.refs, 400)) { const b = db.batch(); part.forEach((r) => b.delete(r)); await b.commit() }
  for (const c of plan.counters) if (c.next < c.current) await db.collection('counters').doc(c.name).set({ value: c.next })
  await db.collection('audit_logs').doc(`aud_purge_${Date.now()}`).create({
    user_id: who, action: 'delete', module: 'maintenance', record_id: null, old_data: { customers: plan.customers.map((c) => `${c.code} ${c.name}`), removed: plan.byLabel }, new_data: { counters: plan.counters }, created_at: new Date().toISOString(),
  })
}
