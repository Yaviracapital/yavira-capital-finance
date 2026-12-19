import type { Firestore } from 'firebase-admin/firestore'
export interface ResetPlan { rows: { name: string; count: number; keep: boolean }[]; keep: string[] }
export function planReset(db: Firestore, opts?: { keepSettings?: boolean }): Promise<ResetPlan>
export function executeReset(db: Firestore, plan: ResetPlan): Promise<{ deleted: number; profiles: number }>
