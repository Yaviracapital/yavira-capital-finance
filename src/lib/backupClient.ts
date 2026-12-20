// Downloads a full backup: asks the server for every collection a page at a time and saves one JSON file on this device.
import { callCommand } from './commandApi'
import { BRAND } from '../config/brand'

// Kept in step with server/backup.ts BACKUP_COLLECTIONS (a test compares both with the security rules).
export const BACKUP_COLLECTION_NAMES = [
  'profiles', 'customers', 'loans', 'loan_installments', 'schedule_revisions', 'loan_consolidations', 'collections', 'receipts',
  'expense_categories', 'expenses', 'capital_pools', 'capital_transactions', 'audit_logs', 'settings', 'counters', 'client_errors', 'reminder_tasks', 'notification_prefs',
  'credit_assessments',
] as const
export const LAST_BACKUP_KEY = `${BRAND.storagePrefix}:last-backup`

interface Page { collection: string; docs: { id: string; data: Record<string, unknown> }[]; next: string | null }

export async function downloadFullBackup(onProgress: (text: string) => void): Promise<{ documents: number; filename: string }> {
  const collections: Record<string, { id: string; data: Record<string, unknown> }[]> = {}
  let documents = 0
  for (const name of BACKUP_COLLECTION_NAMES) {
    collections[name] = []
    let after: string | undefined
    for (;;) {
      onProgress(`Reading ${name.replace(/_/g, ' ')}… (${documents} records so far)`)
      const page = await callCommand<Page>('exportCollectionPage', { collection: name, after, begin: name === BACKUP_COLLECTION_NAMES[0] && !after })
      collections[name].push(...page.docs)
      documents += page.docs.length
      if (!page.next) break
      after = page.next
    }
  }
  const stamp = new Date().toISOString()
  const file = { format: 'yavira-backup', version: 1, exported_at: stamp, project_id: (import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined) ?? null, collections }
  const filename = `yavira-backup-${stamp.slice(0, 10)}.json`
  const url = URL.createObjectURL(new Blob([JSON.stringify(file)], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
  localStorage.setItem(LAST_BACKUP_KEY, stamp)
  return { documents, filename }
}
