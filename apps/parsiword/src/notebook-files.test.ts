import { describe, expect, it } from 'vitest';
import { webNotebook, type DirectoryHandle, type EditableFile } from './source-files';

/** Models case-insensitive lookup semantics; writes are observable file bytes. */
function folder(insensitive = true, initial = { 'Notes.md': 'Existing note', 'source.md': 'Source' } as Record<string, string>) {
  const contents = new Map(Object.entries(initial).map(([name, text]) => [name, new TextEncoder().encode(text)]));
  const lookup = (name: string) => [...contents.keys()].find(item => insensitive ? item.toLowerCase() === name.toLowerCase() : item === name);
  const handle = (name: string): EditableFile => ({ kind: 'file', name, getFile: async () => new File([contents.get(name)! as Uint8Array<ArrayBuffer>], name),
    isSameEntry: async other => other.name === name,
    createWritable: async () => { let pending = new Uint8Array(); return { write: async value => { pending = value; }, close: async () => { contents.set(name, pending); }, abort: async () => {} }; },
  });
  const directory: DirectoryHandle = { kind: 'directory', name: 'case-insensitive',
    async *values() { for (const name of contents.keys()) yield handle(name); },
    getFileHandle: async (name, options) => { const key = lookup(name); if (key) return handle(key); if (!options?.create) throw new DOMException('Missing', 'NotFoundError'); contents.set(name, new Uint8Array()); return handle(name); },
    getDirectoryHandle: async () => { throw new DOMException('Missing', 'NotFoundError'); },
    removeEntry: async name => { const key = lookup(name); if (key) contents.delete(key); },
  };
  return { directory, text: (name: string) => new TextDecoder().decode(contents.get(name)) };
}
describe('notebook destination identity', () => {
  it('does not truncate a case-insensitive existing file when creating a differently cased name', async () => {
    const fs = folder(), notebook = await webNotebook(fs.directory);
    expect((await notebook.mutate!({ action: 'file', target: 'notes.md', ids: [] }))[0].status).toBe('exists');
    expect(fs.text('Notes.md')).toBe('Existing note');
  });
  it('requires explicit replacement for a case-insensitive copy collision', async () => {
    const fs = folder(), notebook = await webNotebook(fs.directory);
    expect((await notebook.mutate!({ action: 'copy', target: 'notes.md', ids: ['source.md'] }))[0].status).toBe('exists');
    expect(fs.text('Notes.md')).toBe('Existing note');
  });
  it('deletes the selected provider name verbatim, preserving its unselected sibling', async () => {
    const fs = folder(false, { ' note.md': 'Selected', 'note.md': 'Neighbor' }), notebook = await webNotebook(fs.directory);
    expect((await notebook.mutate!({ action: 'delete', ids: [' note.md'], target: '' }))[0].status).toBe('ok');
    expect(fs.text('note.md')).toBe('Neighbor');
    expect(fs.text(' note.md')).toBe('');
  });
  it('moves the selected file without deleting a normalized neighboring name', async () => {
    const fs = folder(false, { ' note.md': 'Selected', 'note.md': 'Neighbor' }), notebook = await webNotebook(fs.directory);
    expect((await notebook.mutate!({ action: 'move', ids: [' note.md'], target: 'moved.md' }))[0].status).toBe('ok');
    expect(fs.text('moved.md')).toBe('Selected');
    expect(fs.text('note.md')).toBe('Neighbor');
    expect(fs.text(' note.md')).toBe('');
  });
});
