/**
 * Keeps the logo chosen at email sign-up in this browser (IndexedDB) until the
 * user verifies their email, because there is no Supabase session to upload it
 * with before then. The dashboard picks it up after verification.
 *
 * Best effort: every function swallows storage errors, and a logo that can't be
 * kept (private mode, another device) just means the church starts without one.
 */

const DB_NAME = "churchquest"
const STORE = "pending-logos"
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

type PendingLogo = {
  file: Blob
  name: string
  type: string
  savedAt: number
}

function keyFor(email: string) {
  return email.trim().toLowerCase()
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function withStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDb()
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = run(db.transaction(STORE, mode).objectStore(STORE))
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  } finally {
    db.close()
  }
}

export async function savePendingLogo(email: string, logo: File) {
  try {
    const entry: PendingLogo = {
      file: logo,
      name: logo.name,
      type: logo.type,
      savedAt: Date.now(),
    }
    await withStore("readwrite", (store) => store.put(entry, keyFor(email)))
  } catch {
    // Storage unavailable: the church will be created without a logo.
  }
}

export async function getPendingLogo(email: string): Promise<File | null> {
  try {
    const entry = await withStore<PendingLogo | undefined>("readonly", (store) =>
      store.get(keyFor(email)),
    )
    if (!entry || Date.now() - entry.savedAt > MAX_AGE_MS) return null
    return new File([entry.file], entry.name, { type: entry.type })
  } catch {
    return null
  }
}

export async function clearPendingLogo(email: string) {
  try {
    await withStore("readwrite", (store) => store.delete(keyFor(email)))
  } catch {
    // Nothing to clean up.
  }
}
