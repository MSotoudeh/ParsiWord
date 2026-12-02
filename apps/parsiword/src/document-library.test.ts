import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { defaultSettings } from '@parsiword/core/document';
import { DocumentLibrary } from './document-library';
function memory() {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } } as Storage;
}
const draft = (docId: string, markdown = 'متن فارسی') => ({ docId, markdown, settings: { ...defaultSettings, title: 'هم‌نام' } });
describe('transactional document library', () => {
  it('migrates empty and oversized drafts copy-first, once, and preserves recovery IDs', async () => {
    const storage = memory(), factory = new IDBFactory();
    storage.setItem('parsiword-draft-v1', JSON.stringify({ markdown: '', settings: defaultSettings }));
    storage.setItem('parsiword-recovery-v1', JSON.stringify([{ id: 'one', title: 'قبلی', markdown: 'x'.repeat(500001), timestamp: 1 }]));
    let library = await DocumentLibrary.open(factory, storage);
    expect((await library.active())?.markdown).toBe('');
    expect((await library.list()).find(item => item.docId === 'legacy-recovery:one')?.markdown.length).toBe(500001);
    await library.save(draft('legacy-current', 'جدید'));
    library.close();
    library = await DocumentLibrary.open(factory, storage);
    expect((await library.active())?.markdown).toBe('جدید');
    expect(await library.list()).toHaveLength(2);
    expect(storage.getItem('parsiword-draft-v1')).not.toBeNull();
    library.close();
  });
  it('keeps same-title documents separate, revisions and settings across restart', async () => {
    const storage = memory(), factory = new IDBFactory();
    let library = await DocumentLibrary.open(factory, storage);
    await library.save(draft('a'));
    await library.save(draft('b', 'دوم'));
    await library.save({ ...draft('a', 'متن ویرایش‌شده'), settings: { ...defaultSettings, title: 'عنوان جدید' } });
    library.close();
    library = await DocumentLibrary.open(factory, storage);
    expect(await library.list()).toHaveLength(2);
    expect(await library.active()).toMatchObject({ docId: 'a', revision: 2, markdown: 'متن ویرایش‌شده', settings: { title: 'عنوان جدید' } });
    expect(storage.getItem('parsiword-document-journal-v1')).toBeNull();
    library.close();
  });
  it('replays a pagehide journal on startup before choosing the active document', async () => {
    const storage = memory(), factory = new IDBFactory();
    const library = await DocumentLibrary.open(factory, storage);
    await library.save(draft('a', 'قدیمی'));
    library.close();
    storage.setItem('parsiword-document-journal-v1', JSON.stringify([{ ...draft('a', 'آخرین کلید'), schema: 1, revision: 1, updatedAt: 12 }]));
    const recovered = await DocumentLibrary.open(factory, storage);
    expect(await recovered.active()).toMatchObject({ markdown: 'آخرین کلید', revision: 2 });
    expect(storage.getItem('parsiword-document-journal-v1')).toBeNull();
    recovered.close();
  });
  it('serializes rapid switches without dropping another document from the journal', async () => {
    const storage = memory();
    const library = await DocumentLibrary.open(new IDBFactory(), storage);
    await Promise.all([library.save(draft('a', 'اول')), library.save(draft('b', 'دوم')), library.save(draft('a', 'سوم'))]);
    expect((await library.list()).map(item => item.markdown).sort()).toEqual(['دوم', 'سوم']);
    expect((await library.active())?.docId).toBe('a');
    library.close();
  });
  it('does not silently replace a corrupt or unsupported journal', async () => {
    const storage = memory();
    storage.setItem('parsiword-document-journal-v1', '[{"schema":99}]');
    await expect(DocumentLibrary.open(new IDBFactory(), storage)).rejects.toThrow('Invalid recovery journal');
    expect(storage.getItem('parsiword-document-journal-v1')).toBe('[{"schema":99}]');
  });
  it('reports quota failure before claiming the draft was saved', async () => {
    const storage = memory();
    const library = await DocumentLibrary.open(new IDBFactory(), storage);
    storage.setItem = () => { throw new Error('QuotaExceeded'); };
    expect(() => library.save(draft('a'))).toThrow('QuotaExceeded');
    expect(await library.list()).toEqual([]);
    library.close();
  });
});
