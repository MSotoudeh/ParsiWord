import { normalizeSettings, isExportSettings, type ExportSettings } from '@parsiword/core/document';

export type LocalDocument = {
  schema: 1; docId: string; markdown: string; settings: ExportSettings;
  sourceName?: string; revision: number; updatedAt: number;
};
export type DraftInput = { docId: string; markdown: string; settings: ExportSettings; sourceName?: string };
const journalKey = 'parsiword-document-journal-v1';
const legacyKey = 'parsiword-draft-v1';
function valid(value: unknown): value is LocalDocument {
  const item = value as LocalDocument | null;
  return !!item && item.schema === 1 && typeof item.docId === 'string' && !!item.docId
    && typeof item.markdown === 'string' && isExportSettings(item.settings) && Number.isInteger(item.revision)
    && item.revision >= 1 && Number.isFinite(item.updatedAt)
    && (item.sourceName === undefined || typeof item.sourceName === 'string');
}
function completed(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('Document transaction failed'));
  });
}
function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
}

/** IndexedDB transactions are the authority; the synchronous journal protects pagehide writes. */
export class DocumentLibrary {
  private queue = Promise.resolve();
  private constructor(private db: IDBDatabase, private storage: Storage) {}
  static async open(factory: IDBFactory, storage: Storage, name = 'parsiword-documents') {
    const request = factory.open(name, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('documents', { keyPath: 'docId' });
      request.result.createObjectStore('meta');
    };
    const db = await result(request);
    db.onversionchange = () => db.close();
    const library = new DocumentLibrary(db, storage);
    try {
      await library.migrate();
      const raw = storage.getItem(journalKey);
      if (raw) {
        // Do not discard an unreadable journal or overwrite it with starter content.
        const entries: unknown = JSON.parse(raw);
        if (!Array.isArray(entries) || !entries.every(valid)) throw new Error('Invalid recovery journal');
        for (const entry of entries) await library.commit(entry);
        storage.removeItem(journalKey);
      }
      return library;
    } catch (error) { db.close(); throw error; }
  }
  private async migrate() {
    const check = this.db.transaction('meta', 'readonly');
    if (await result(check.objectStore('meta').get('legacy-migrated'))) return;
    const records: LocalDocument[] = [];
    const raw = this.storage.getItem(legacyKey);
    if (raw) {
      try {
        const draft = JSON.parse(raw);
        if (typeof draft.markdown === 'string') records.push({ schema: 1, docId: 'legacy-current', markdown: draft.markdown, settings: normalizeSettings(draft.settings), revision: 1, updatedAt: Date.now() });
      } catch { /* Keep malformed legacy data untouched for manual recovery. */ }
    }
    try {
      const previous = JSON.parse(this.storage.getItem('parsiword-recovery-v1') ?? '[]');
      if (Array.isArray(previous)) for (const draft of previous) {
        if (typeof draft?.id !== 'string' || typeof draft.markdown !== 'string' || typeof draft.title !== 'string') continue;
        records.push({ schema: 1, docId: `legacy-recovery:${draft.id}`, markdown: draft.markdown,
          settings: normalizeSettings({ title: draft.title }), revision: 1, updatedAt: Number.isFinite(draft.timestamp) ? draft.timestamp : 0 });
      }
    } catch { /* Original recovery shelf remains available. */ }
    const tx = this.db.transaction(['documents', 'meta'], 'readwrite');
    const done = completed(tx);
    records.forEach(record => tx.objectStore('documents').put(record));
    if (records.some(record => record.docId === 'legacy-current')) tx.objectStore('meta').put('legacy-current', 'active');
    tx.objectStore('meta').put(true, 'legacy-migrated');
    await done;
    // Legacy keys are deliberately retained: migration is copy-first and restart-safe.
  }
  async list(): Promise<LocalDocument[]> {
    await this.queue;
    const records: unknown[] = await result(this.db.transaction('documents').objectStore('documents').getAll());
    return records.filter(valid).sort((a, b) => b.updatedAt - a.updatedAt);
  }
  async active(): Promise<LocalDocument | undefined> {
    const id = await result(this.db.transaction('meta').objectStore('meta').get('active'));
    const record = typeof id === 'string' ? await result(this.db.transaction('documents').objectStore('documents').get(id)) : undefined;
    return valid(record) ? record : undefined;
  }
  save(input: DraftInput): Promise<void> {
    const raw = this.storage.getItem(journalKey);
    const entries: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(entries) || !entries.every(valid)) throw new Error('Invalid recovery journal');
    const record: LocalDocument = { ...input, settings: normalizeSettings(input.settings), schema: 1, revision: 1, updatedAt: Date.now() };
    // Preserve uncommitted drafts for other documents, even when switching rapidly.
    this.storage.setItem(journalKey, JSON.stringify([...entries.filter(entry => entry.docId !== input.docId), record]));
    const task = this.queue.catch(() => undefined).then(async () => {
      await this.commit(record);
      const pending: unknown = JSON.parse(this.storage.getItem(journalKey) ?? '[]');
      if (!Array.isArray(pending) || !pending.every(valid)) throw new Error('Invalid recovery journal');
      const remaining = pending.filter(entry => entry.docId !== record.docId || entry.updatedAt !== record.updatedAt || entry.markdown !== record.markdown || JSON.stringify(entry.settings) !== JSON.stringify(record.settings));
      if (remaining.length) this.storage.setItem(journalKey, JSON.stringify(remaining));
      else this.storage.removeItem(journalKey);
    });
    this.queue = task;
    return task;
  }
  private async commit(record: LocalDocument) {
    const tx = this.db.transaction(['documents', 'meta'], 'readwrite');
    const done = completed(tx);
    const store = tx.objectStore('documents');
    const get = store.get(record.docId);
    get.onsuccess = () => {
      const previous: unknown = get.result;
      store.put({ ...record, sourceName: record.sourceName ?? (valid(previous) ? previous.sourceName : undefined), revision: valid(previous) ? previous.revision + (previous.markdown === record.markdown && JSON.stringify(previous.settings) === JSON.stringify(record.settings) ? 0 : 1) : 1 });
      tx.objectStore('meta').put(record.docId, 'active');
    };
    await done;
  }
  close() { this.db.close(); }
}
