/** Team images and the pending upload list are separate from device-only notes. */
async function transaction<T>(mode: IDBTransactionMode, run: (files: IDBObjectStore, pending: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open("revia-team-images", 1);
    open.onupgradeneeded = () => {
      open.result.createObjectStore("files");
      open.result.createObjectStore("pending");
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(["files", "pending"], mode);
      const result = run(tx.objectStore("files"), tx.objectStore("pending"));
      tx.oncomplete = () => resolve(result.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export const imageCache = {
  get(key: string): Promise<Blob | undefined> {
    return transaction("readonly", (files) => files.get(key));
  },
  save(key: string, file: Blob, queue = false) {
    return transaction("readwrite", (files, pending) => {
      if (queue) pending.put(true, key);
      return files.put(file, key);
    });
  },
  pending(prefix: string) {
    return transaction("readonly", (_, pending) => pending.getAllKeys(IDBKeyRange.bound(prefix, prefix + "\uffff")));
  },
  uploaded(key: string) {
    return transaction("readwrite", (_, pending) => pending.delete(key));
  },
};
