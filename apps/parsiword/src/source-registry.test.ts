import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { defaultSettings } from '@parsiword/core/document';
import { DocumentLibrary } from './document-library';
import { SourceRegistry } from './source-registry';
import { bindSourceFile, type EditableFile } from './source-files';
function memory() {
  const map = new Map<string, string>();
  return { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => { map.set(key, value); }, removeItem: (key: string) => { map.delete(key); } } as Storage;
}
const text = (value: string) => new TextEncoder().encode(value);
describe('durable file identity and drafts', () => {
  it('upgrades a version-one database without replacing the active document or its settings', async () => {
    const factory = new IDBFactory(), storage = memory();
    const record = { schema: 1, docId: 'old-file', markdown: 'نسخهٔ قبلی', settings: { ...defaultSettings, title: 'عنوان من' }, sourceName: 'old.md', revision: 3, updatedAt: 1 };
    await new Promise<void>((resolve, reject) => {
      const request = factory.open('parsiword-documents', 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('documents', { keyPath: 'docId' }).put(record);
        const meta = request.result.createObjectStore('meta');
        meta.put(true, 'legacy-migrated'); meta.put(record.docId, 'active');
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => { request.result.close(); resolve(); };
    });
    const library = await DocumentLibrary.open(factory, storage);
    expect(await library.active()).toEqual(record);
    expect(await library.bindSource('android', 'new-source', async () => false)).toMatchObject({ kind: 'android', locator: 'new-source' });
    library.close();
  });
  it('deduplicates source locators, including same-name files, across restart', async () => {
    const factory = new IDBFactory(), storage = memory();
    let library = await DocumentLibrary.open(factory, storage);
    const one = await library.bindSource('android', 'opaque-one', async old => old === 'opaque-one');
    const two = await library.bindSource('android', 'opaque-two', async old => old === 'opaque-two');
    expect(one.docId).not.toBe(two.docId);
    library.close();
    library = await DocumentLibrary.open(factory, storage);
    expect(await library.bindSource('android', 'opaque-one', async old => old === 'opaque-one')).toEqual(one);
    expect(library.source(one.sourceId)?.locator).toBe('opaque-one');
    library.close();
  });
  it('serializes competing source registrations and retains pins and usage across autosaves', async () => {
    const factory = new IDBFactory(), storage = memory();
    let library = await DocumentLibrary.open(factory, storage);
    const [one, again] = await Promise.all([library.bindSource('android', 'one', async old => old === 'one'), library.bindSource('android', 'one', async old => old === 'one')]);
    expect(one).toEqual(again);
    const draft = { docId: one.docId, markdown: 'نسخه', diskText: 'اصل', sourceId: one.sourceId, settings: defaultSettings };
    await library.save(draft);
    await Promise.all([library.setFavorite(one.docId, true), library.markOpened(one.docId), library.save({ ...draft, markdown: 'نسخه تازه' })]);
    await library.save({ docId: 'other', markdown: 'Other', settings: defaultSettings });
    expect((await library.list())[0].docId).toBe(one.docId);
    library.close(); library = await DocumentLibrary.open(factory, storage);
    expect(await library.document(one.docId)).toMatchObject({ favorite: true, openCount: 2, markdown: 'نسخه تازه', diskText: 'اصل', sourceId: one.sourceId });
    library.close();
  });
  it('restores a dirty draft while preserving its disk baseline and stable source ID', async () => {
    const library = await DocumentLibrary.open(new IDBFactory(), memory());
    const binding = await library.bindSource('android', 'one', async old => old === 'one');
    await library.save({ docId: binding.docId, markdown: 'ویرایش محلی', diskText: 'اصل', sourceId: binding.sourceId, sourceName: 'same.md', settings: defaultSettings });
    const registry = new SourceRegistry(library);
    const remote = bindSourceFile('same.md', text('اصل'), async () => text('اصل'), async () => {});
    const file = await registry.android({ ...remote, sourceId: 'one' });
    expect(file).toMatchObject({ text: 'ویرایش محلی', diskText: 'اصل', sourceId: binding.sourceId, docId: binding.docId });
    expect(file?.saveOriginal).toBeTypeOf('function');
    const changed = await registry.android({ ...bindSourceFile('same.md', text('تغییر بیرونی'), async () => text('تغییر بیرونی'), async () => {}), sourceId: 'one' });
    expect(changed?.text).toBe('ویرایش محلی');
    expect(changed?.saveOriginal).toBeUndefined();
    expect((await changed?.readOriginal?.())?.text).toBe('تغییر بیرونی');
    library.close();
  });
  it('keeps in-place access usable when a nonstandard handle cannot be persisted', async () => {
    const library = await DocumentLibrary.open(new IDBFactory(), memory());
    const registry = new SourceRegistry(library);
    const file = bindSourceFile('same.md', text('original'), async () => text('original'), async () => {});
    const handle = { isSameEntry: async () => false, getFile: async () => new File([], 'same.md') } as unknown as EditableFile;
    expect(await registry.web(file, handle)).toBe(file);
    library.close();
  });
  it('refreshes a source without granting permission to overwrite an externally changed file', async () => {
    let bytes: Uint8Array = text('original');
    const file = bindSourceFile('same.md', bytes, async () => bytes, async next => { bytes = next; });
    bytes = text('external');
    expect(await file.saveOriginal?.('local')).toBe('conflict');
    const latest = await file.readOriginal!();
    expect(latest.text).toBe('external');
    bytes = text('external again');
    expect(await latest.saveOriginal?.('local')).toBe('conflict');
    expect(new TextDecoder().decode(bytes)).toBe('external again');
  });
});
