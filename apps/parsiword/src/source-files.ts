import type { NotebookFolder, OpenedMarkdown } from '@parsiword/core/host';
import { MAX_TEXT_FILE_BYTES, decodeTextFile, encodeTextFile, sameFileBytes } from '@parsiword/core/document';
import { ParsiWordError } from '@parsiword/core/errors';

export interface EditableFile {
  isSameEntry?: (other: EditableFile) => Promise<boolean>;
  requestPermission?: (options: { mode: 'readwrite' }) => Promise<string>;
  kind: 'file';
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{
    write(data: Uint8Array<ArrayBuffer>): Promise<void>;
    close(): Promise<void>;
    abort(): Promise<void>;
  }>;
}

interface DirectoryHandle {
  kind: 'directory';
  name: string;
  values(): AsyncIterableIterator<DirectoryHandle | EditableFile>;
}

const browser = globalThis as typeof globalThis & {
  showDirectoryPicker?: (options: { mode: 'readwrite' }) => Promise<DirectoryHandle>;
  showOpenFilePicker?: (options: {
    types: { description: string; accept: Record<string, string[]> }[];
  }) => Promise<EditableFile[]>;
};

export function hasEditableFilePicker() {
  return typeof browser.showOpenFilePicker === 'function';
}

async function fileBytes(handle: EditableFile) {
  const file = await handle.getFile();
  if (file.size > MAX_TEXT_FILE_BYTES) throw new ParsiWordError('FILE_TOO_LARGE');
  return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
}

export async function openEditableFile(onHandle?: (file: OpenedMarkdown, handle: EditableFile) => Promise<OpenedMarkdown>): Promise<OpenedMarkdown | null> {
  let handle: EditableFile | undefined;
  try {
    [handle] = await browser.showOpenFilePicker?.({
      types: [{ description: 'Markdown / Text', accept: { 'text/plain': ['.md', '.markdown', '.mdown', '.mkd', '.txt'] } }],
    }) ?? [];
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return null;
    throw error;
  }
  if (!handle) return null;
  const file = await openHandle(handle);
  return onHandle ? onHandle(file, handle) : file;
}

export async function reopenWebFile(selected: EditableFile): Promise<OpenedMarkdown> {
  const writable = selected.requestPermission ? await selected.requestPermission({ mode: 'readwrite' }) === 'granted' : true;
  return openHandle(selected, writable);
}

async function openHandle(selected: EditableFile, writable = true) {
  const { name, bytes } = await fileBytes(selected);
  return bindSourceFile(name, bytes, async () => (await fileBytes(selected)).bytes, async next => {
    const writer = await selected.createWritable();
    try {
      await writer.write(next.slice());
      await writer.close();
    } catch (error) {
      await writer.abort().catch(() => undefined);
      throw error;
    }
  }, writable);
}

export function bindSourceFile(name: string, bytes: Uint8Array, read: () => Promise<Uint8Array>,
  write: (bytes: Uint8Array) => Promise<void>, writable = true): OpenedMarkdown {
  const { text, encoding } = decodeTextFile(bytes);
  let baseline = bytes;
  return {
    name: name.replace(/\.(md|markdown|mdown|mkd|txt)$/i, '').slice(0, 90),
    text,
    sourceName: name,
    connected: true,
    diskText: text,
    readOriginal: async () => bindSourceFile(name, await read(), read, write, writable),
    saveOriginal: writable ? async markdown => {
      const latest = await read();
      if (!sameFileBytes(baseline, latest)) return 'conflict';
      const next = encodeTextFile(markdown, encoding);
      if (!sameFileBytes(baseline, next)) {
        await write(next);
        if (!sameFileBytes(await read(), next)) return 'conflict';
        baseline = next;
      }
      return 'saved';
    } : undefined,
  };
}

export function hasNotebookPicker() {
  return typeof browser.showDirectoryPicker === 'function';
}

export async function openWebNotebook(onHandle?: (file: OpenedMarkdown, handle: EditableFile) => Promise<OpenedMarkdown>): Promise<NotebookFolder | null> {
  let folder: DirectoryHandle | undefined;
  try {
    folder = await browser.showDirectoryPicker?.({ mode: 'readwrite' });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return null;
    throw error;
  }
  if (!folder) return null;
  const handles = new Map<string, EditableFile>();
  let visited = 0;
  async function list(directory: DirectoryHandle, parent: string, depth: number) {
    if (depth > 8) return;
    for await (const entry of directory.values()) {
      if (++visited > 2000) return;
      if (entry.name.startsWith('.')) continue;
      const path = parent + entry.name;
      if (entry.kind === 'directory') await list(entry, path + '/', depth + 1);
      else if (/\.(md|markdown|mdown|mkd|txt)$/i.test(entry.name)) handles.set(path, entry);
    }
  }
  await list(folder, '', 0);
  return {
    name: folder.name,
    files: [...handles.keys()].map(path => ({ id: path, path })),
    open: async id => {
      const handle = handles.get(id);
      if (!handle) return null;
      const file = await openHandle(handle);
      return onHandle ? onHandle(file, handle) : file;
    },
  };
}
