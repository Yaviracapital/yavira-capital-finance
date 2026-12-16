import type { Firestore, Transaction } from 'firebase-admin/firestore'
import type { CapitalPoolRow } from '../types/database.types'
import { BUSINESS } from '../config/business'
import { CommandError, formatCode, reserveCounter, type Actor, type ServerContext } from './core'

export const DEFAULT_POOL_ID = 'pool_default'

/**
 * Finds the capital pool a posting belongs to, or PLANS the single default pool if none exists yet (decision D-4: one pool).
 * Does all its reads now and returns `commit`, which performs the writes -- call it only after every read of the transaction
 * is done (Firestore requires reads before writes). A concurrent first use is safe: the pool has a fixed id, so both
 * transactions write the same document and the counter transaction conflict makes one retry and see it.
 */
export async function loadOrPlanPool(tx: Transaction, ctx: ServerContext, actor: Actor, explicitId: string | null): Promise<{ pool: CapitalPoolRow; commit: () => void }> {
  const db: Firestore = ctx.db
  if (explicitId) {
    const snap = await tx.get(db.collection('capital_pools').doc(explicitId))
    if (!snap.exists) throw new CommandError('Capital pool not found.', 404)
    const pool = { id: snap.id, ...snap.data() } as CapitalPoolRow
    if (pool.status !== 'active') throw new CommandError('The capital pool is inactive.')
    return { pool, commit: () => undefined }
  }
  const found = await tx.get(db.collection('capital_pools').where('is_default', '==', true).limit(1))
  if (!found.empty) {
    const pool = { id: found.docs[0].id, ...found.docs[0].data() } as CapitalPoolRow
    if (pool.status !== 'active') throw new CommandError('The capital pool is inactive.')
    return { pool, commit: () => undefined }
  }
  const counter = await reserveCounter(tx, db, 'pool_code')
  const now = ctx.now().toISOString()
  const pool: CapitalPoolRow = {
    id: DEFAULT_POOL_ID,
    pool_code: formatCode(BUSINESS.codePrefixes.pool, counter.value),
    name: 'Main Pool',
    is_default: true,
    minimum_reserve: BUSINESS.defaultMinimumReserve,
    status: 'active',
    created_by: actor.uid,
    created_at: now,
    updated_at: now,
  }
  return {
    pool,
    commit: () => {
      const doc: Partial<CapitalPoolRow> = { ...pool }
      delete doc.id
      tx.set(db.collection('capital_pools').doc(DEFAULT_POOL_ID), doc)
      counter.commit()
    },
  }
}
