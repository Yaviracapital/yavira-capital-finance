import type { DocumentReference, Firestore } from 'firebase-admin/firestore'
export interface PurgePlan { customers: { id: string; code: string; name: string }[]; refs: DocumentReference[]; byLabel: Record<string, number>; counters: { name: string; current: number; next: number }[] }
export function planPurge(db: Firestore, codes: string[]): Promise<PurgePlan>
export function executePurge(db: Firestore, plan: PurgePlan, who?: string): Promise<void>
