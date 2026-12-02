import { describe, expect, it } from 'vitest';
import { notebookOptions, notebookPath, searchNotebook, reviewedNotebookReplacements, type NotebookMutation } from './notebook';
describe('notebook boundaries and search', () => {
  it('freezes each reviewed collision path independently of later edits and batch size', () => {
    const command: NotebookMutation = { action: 'copy', ids: ['a.md', 'b.md'], target: 'destination' };
    const retry = reviewedNotebookReplacements(command, [{ id: 'a.md', path: 'destination/a.md', status: 'ok' }, { id: 'b.md', path: 'destination/b.md', status: 'exists' }]);
    command.target = 'unreviewed.md'; command.action = 'move';
    expect(retry).toEqual([{ action: 'copy', ids: ['b.md'], target: 'destination/b.md', replace: true }]);
  });
  it('rejects escaping paths and preserves valid Persian relative paths', () => {
    for (const path of ['../secret', '/root/file', 'a/../b', 'C:/file', 'a//b', 'a\u0000b']) expect(() => notebookPath(path)).toThrow();
    expect(notebookPath('یادداشت/فایل.md')).toBe('یادداشت/فایل.md');
    expect(notebookOptions({ depth: 100, maximum: 999999 }).depth).toBe(20);
  });
  it('searches only listed files, skips directories and missing entries, and cancels', async () => {
    const files = [{ id: 'one', path: 'one.md' }, { id: 'dir', path: 'dir', kind: 'directory' }, { id: 'missing', path: 'missing.md' }];
    const result = await searchNotebook(files, 'کتاب', async id => { if (id !== 'one') throw new Error(); return 'این كتاب من است'; }, new AbortController().signal, () => {});
    expect(result).toHaveLength(1); expect(result[0].id).toBe('one');
    const controller = new AbortController(); controller.abort();
    await expect(searchNotebook(files, 'کتاب', async () => '', controller.signal, () => {})).rejects.toThrow();
  });
});
