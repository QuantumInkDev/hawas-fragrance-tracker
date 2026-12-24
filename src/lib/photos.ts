/**
 * The user's own bottle photos, kept in IndexedDB because localStorage is too small for images.
 *
 * A fragrance points at its photo by `photo_id`. Stored photos are never edited: replacing one
 * saves a new photo under a new id. That makes undo safe, because the old id still works. Photos
 * nothing points at any more are cleaned up a day later by `prune`.
 */
const DB_NAME = 'hawas-photos';
const STORE = 'photos';
const DAY_MS = 86_400_000;

/** About 1.5 MB. Photos the app saves are far smaller; this only limits imported files. */
const MAX_PHOTO_CHARS = 2_000_000;

interface StoredPhoto {
  id: string;
  data: string;
  added_at: number;
}

export const isPhotoId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v);

/** A plain bitmap data URL. SVG is excluded because it can carry scripts and links. */
export const isPhotoData = (v: unknown): v is string =>
  typeof v === 'string' && v.length <= MAX_PHOTO_CHARS && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(v);

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Run one transaction, and resolve only once the browser has committed it. */
async function transact<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await open();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = run(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request?.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function getPhoto(id: string): Promise<string | null> {
  const found = await transact<StoredPhoto | undefined>('readonly', (store) => store.get(id));
  return isPhotoData(found?.data) ? found.data : null;
}

export async function savePhotos(photos: ReadonlyMap<string, string>): Promise<void> {
  if (photos.size === 0) return;
  await transact('readwrite', (store) => {
    for (const [id, data] of photos) store.put({ id, data, added_at: Date.now() } satisfies StoredPhoto);
  });
}

/** Delete photos that no fragrance uses, once they're a day old (undo may still need newer ones). */
export async function prunePhotos(inUse: ReadonlySet<string>, now = Date.now()): Promise<void> {
  await transact('readwrite', (store) => {
    const request = store.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const photo = cursor.value as StoredPhoto;
      if (!inUse.has(photo.id) && now - photo.added_at > DAY_MS) cursor.delete();
      cursor.continue();
    };
  });
}
