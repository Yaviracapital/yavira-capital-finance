// Restores a backup file (made by Settings -> "Download full backup") into a Firestore. Library part: no I/O of its own, so the test
// suite can run it against the emulator. Refuses to write into a database that already has data unless told to.
export const BACKUP_FORMAT = 'yavira-backup'

/** Cheap structural check, so a wrong or truncated file is refused before anything is written. */
export function validateBackup(backup) {
  if (!backup || backup.format !== BACKUP_FORMAT || backup.version !== 1 || typeof backup.collections !== 'object' || backup.collections === null) throw new Error('This is not a Yavira backup file (wrong format or version).')
  for (const [name, docs] of Object.entries(backup.collections)) {
    if (!Array.isArray(docs)) throw new Error(`Collection ${name} is malformed.`)
    for (const d of docs) if (typeof d?.id !== 'string' || typeof d?.data !== 'object' || d.data === null) throw new Error(`Collection ${name} contains a malformed document.`)
  }
  return Object.fromEntries(Object.entries(backup.collections).map(([n, d]) => [n, d.length]))
}

async function hasData(db, names) {
  for (const name of names) if (!(await db.collection(name).limit(1).get()).empty) return name
  return null
}

/** Writes every document (batches of 400). Returns the number of documents written per collection. */
export async function restoreBackup(db, backup, { allowNonEmpty = false } = {}) {
  const counts = validateBackup(backup)
  const names = Object.keys(counts)
  if (!allowNonEmpty) {
    const found = await hasData(db, names)
    if (found) throw new Error(`The target database already has data (${found}). Restore into an empty project, or pass --allow-non-empty to overwrite matching documents.`)
  }
  for (const name of names) {
    const docs = backup.collections[name]
    for (let i = 0; i < docs.length; i += 400) {
      const batch = db.batch()
      for (const d of docs.slice(i, i + 400)) batch.set(db.collection(name).doc(d.id), d.data)
      await batch.commit()
    }
  }
  return counts
}
