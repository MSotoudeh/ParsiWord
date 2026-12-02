import { newDocumentId, validateInk, validateInkCollection, type InkRecord } from '@parsiword/core/host';
import { normalizeSettings, isExportSettings, type ExportSettings } from '@parsiword/core/document';

export type LocalDocument = {
  schema: 1; docId: string; markdown: string; settings: ExportSettings;
  sourceName?: string; sourceId?: string; diskText?: string; favorite?: boolean; openedAt?: number; openCount?: number; revision: number; updatedAt: number;
};
export type DraftInput = { docId: string; markdown: string; settings: ExportSettings; sourceName?: string; sourceId?: string; diskText?: string };
const journalKey = 'parsiword-document-journal-v1';
export type SourceBinding = { sourceId: string; docId: string; kind: 'web' | 'android'; locator: unknown };
const legacyKey = 'parsiword-draft-v1';
function valid(value: unknown): value is LocalDocument {
  const item = value as LocalDocument | null;
  return !!item && item.schema === 1 && typeof item.docId === 'string' && !!item.docId
    && typeof item.markdown === 'string' && isExportSettings(item.settings) && Number.isInteger(item.revision)
    && item.revision >= 1 && Number.isFinite(item.updatedAt)
    && (item.sourceName === undefined || typeof item.sourceName === 'string')
    && (item.sourceId === undefined || typeof item.sourceId === 'string')
    && (item.diskText === undefined || typeof item.diskText === 'string')
    && (item.favorite === undefined || typeof item.favorite === 'boolean')
    && (item.openedAt === undefined || Number.isFinite(item.openedAt))
    && (item.openCount === undefined || Number.isInteger(item.openCount) && item.openCount >= 0);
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
  private sources = new Map<string, SourceBinding>();
  private inkQueue = Promise.resolve();
  private bindingQueue = Promise.resolve();
  private queue = Promise.resolve();
  private constructor(private db: IDBDatabase, private storage: Storage) {}
  static async open(factory: IDBFactory, storage: Storage, name = 'parsiword-documents') {
    const request = factory.open(name, 3);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('documents')) db.createObjectStore('documents', { keyPath: 'docId' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      if (!db.objectStoreNames.contains('sources')) db.createObjectStore('sources', { keyPath: 'sourceId' });
      if (!db.objectStoreNames.contains('ink')) db.createObjectStore('ink', { keyPath: ['docId', 'id'] }).createIndex('document', 'docId');
    };
    const db = await result(request);
    db.onversionchange = () => db.close();
    const library = new DocumentLibrary(db, storage);
    try {
      await library.migrate();
      const bindings = await result(db.transaction('sources').objectStore('sources').getAll()) as SourceBinding[];
      bindings.filter(binding => binding && typeof binding.sourceId === 'string' && typeof binding.docId === 'string' && (binding.kind === 'web' || binding.kind === 'android')).forEach(binding => library.sources.set(binding.sourceId, binding));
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
    return records.filter(valid).sort((a, b) => Number(!!b.favorite) - Number(!!a.favorite) || (b.openedAt ?? b.updatedAt) - (a.openedAt ?? a.updatedAt));
  }
  source(id: string) { return this.sources.get(id); }
  async document(id: string): Promise<LocalDocument | undefined> {
    await this.queue;
    const record = await result(this.db.transaction('documents').objectStore('documents').get(id));
    return valid(record) ? record : undefined;
  }
  bindSource(kind: SourceBinding['kind'], locator: unknown, same: (previous: unknown) => Promise<boolean>): Promise<SourceBinding> {
    const task = this.bindingQueue.catch(() => undefined).then(() => this.registerSource(kind, locator, same));
    this.bindingQueue = task.then(() => undefined, () => undefined);
    return task;
  }
  private async registerSource(kind: SourceBinding['kind'], locator: unknown, same: (previous: unknown) => Promise<boolean>): Promise<SourceBinding> {
    for (const binding of this.sources.values()) if (binding.kind === kind && await same(binding.locator)) return binding;
    const binding: SourceBinding = { sourceId: newDocumentId(), docId: newDocumentId(), kind, locator };
    const tx = this.db.transaction('sources', 'readwrite');
    const done = completed(tx);
    try { tx.objectStore('sources').put(binding); } catch (error) { tx.abort(); await done.catch(() => undefined); throw error; }
    await done;
    this.sources.set(binding.sourceId, binding);
    return binding;
  }
  async listInk(docId: string): Promise<InkRecord[]> { await this.inkQueue; return this.readInk(docId); }
  private async readInk(docId: string): Promise<InkRecord[]> {
    const values: unknown[] = await result(this.db.transaction('ink').objectStore('ink').index('document').getAll(docId));
    return values.flatMap(value => { try { return [validateInk(value)]; } catch { return []; } }).sort((a, b) => b.modified - a.modified);
  }
  saveInk(docId: string, input: InkRecord, fallback: { markdown: string; settings: ExportSettings }) {
    const task = this.inkQueue.catch(() => undefined).then(() => this.writeInk(docId, input, fallback));
    this.inkQueue = task.then(() => undefined, () => undefined); return task;
  }
  private async writeInk(docId: string, input: InkRecord, fallback: { markdown: string; settings: ExportSettings }) {
    const record = validateInk(input);
    const previous = await this.readInk(docId);
    if (previous.length >= 100 && !previous.some(item => item.id === record.id) || previous.filter(item => item.id !== record.id).reduce((sum, item) => sum + JSON.stringify(item).length, 0) + JSON.stringify(record).length > 16 * 1024 * 1024) throw new Error('INK_LIMIT');
    if (JSON.stringify(record).length > 4 * 1024 * 1024 || !isExportSettings(fallback.settings)) throw new Error('INK_LIMIT');
    const tx = this.db.transaction(['documents', 'ink'], 'readwrite');
    const done = completed(tx);
    tx.objectStore('ink').put({ ...record, docId });
    const get = tx.objectStore('documents').get(docId);
    get.onsuccess = () => { if (!get.result) tx.objectStore('documents').add({ ...fallback, schema: 1, docId, revision: 1, updatedAt: Date.now() }); };
    await done;
  }
  removeInk(docId: string, id: string) {
    const task = this.inkQueue.catch(() => undefined).then(async () => {
    const tx = this.db.transaction('ink', 'readwrite'); const done = completed(tx);
    tx.objectStore('ink').delete([docId, id]); await done;
    }); this.inkQueue = task.then(() => undefined, () => undefined); return task;
  }
  async restoreDocuments(documents: { markdown: string; settings: ExportSettings; ink?: InkRecord[] }[]): Promise<void> {
    if (!documents.length || documents.length > 200 || documents.some(doc => typeof doc.markdown !== 'string' || doc.markdown.length > 2000004 || !isExportSettings(doc.settings))) throw new Error('PACKAGE_INVALID');
    await this.queue;
    const restored = documents.map(document => ({ document, ink: validateInkCollection(document.ink ?? []) }));
    const tx = this.db.transaction(['documents', 'ink'], 'readwrite');
    const done = completed(tx);
    for (const { document, ink } of restored) { const docId = newDocumentId(); tx.objectStore('documents').add({ markdown: document.markdown, settings: document.settings, schema: 1, docId, revision: 1, updatedAt: Date.now(), openedAt: Date.now(), openCount: 0 }); for (const record of ink) tx.objectStore('ink').add({ ...record, docId }); }
    await done;
  }
  setFavorite(id: string, value: boolean) { return this.metadata(id, previous => ({ ...previous, favorite: value })); }
  markOpened(id: string) { return this.metadata(id, previous => ({ ...previous, openedAt: Date.now(), openCount: (previous.openCount ?? 0) + 1 })); }
  private metadata(id: string, update: (previous: LocalDocument) => LocalDocument): Promise<void> {
    const task = this.queue.catch(() => undefined).then(async () => {
      const tx = this.db.transaction('documents', 'readwrite');
      const done = completed(tx);
      const store = tx.objectStore('documents');
      const get = store.get(id);
      get.onsuccess = () => { if (valid(get.result)) store.put(update(get.result)); };
      await done;
    });
    this.queue = task;
    return task;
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
      store.put({ ...record, favorite: valid(previous) ? previous.favorite : false, openedAt: valid(previous) ? previous.openedAt ?? previous.updatedAt : record.updatedAt, openCount: valid(previous) ? previous.openCount ?? 1 : 1, sourceName: record.sourceName, revision: valid(previous) ? previous.revision + (previous.markdown === record.markdown && JSON.stringify(previous.settings) === JSON.stringify(record.settings) ? 0 : 1) : 1 });
      tx.objectStore('meta').put(record.docId, 'active');
    };
    await done;
  }
  close() { this.db.close(); }
}
