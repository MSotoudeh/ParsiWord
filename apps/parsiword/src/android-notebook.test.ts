import { describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { pickAndroidNotebook } from './android-documents';
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), isTauri: () => true }));
describe('Android notebook selection scope', () => {
  it('binds old handles to the picked tree identity even after a later selection', async () => {
    let count = 0;
    vi.mocked(invoke).mockImplementation(async command => command === 'pick_android_notebook' ? { name: `Folder ${++count}`, selection: `tree-${count}`, files: [], writable: true } : command === 'android_notebook_mutate' ? { results: [] } : { files: [], limited: false });
    const first = await pickAndroidNotebook(), second = await pickAndroidNotebook();
    await first!.mutate!({ action: 'delete', ids: ['note.md'], target: '' });
    expect(vi.mocked(invoke).mock.calls[vi.mocked(invoke).mock.calls.length - 1]).toEqual(['android_notebook_mutate', expect.objectContaining({ selection: 'tree-1' })]);
    await second!.refresh!({ depth: 1, hidden: false, excluded: [], maximum: 10 }, new AbortController().signal);
    expect(vi.mocked(invoke).mock.calls[vi.mocked(invoke).mock.calls.length - 1]).toEqual(['android_notebook_scan', expect.objectContaining({ selection: 'tree-2' })]);
  });
});
