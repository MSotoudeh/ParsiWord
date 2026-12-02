import { notebookOptions, notebookPath, defaultNotebookScan, type NotebookScanOptions, type NotebookMutation, type NotebookMutationResult, type NotebookFile, type NotebookFolder, type OpenedMarkdown } from '@parsiword/core/host';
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

export interface DirectoryHandle {
  move?: (parent: DirectoryHandle, name: string) => Promise<void>;
  getDirectoryHandle?: (name: string, options?: { create?: boolean }) => Promise<DirectoryHandle>;
  getFileHandle?: (name: string, options?: { create?: boolean }) => Promise<EditableFile>;
  removeEntry?: (name: string, options?: { recursive?: boolean }) => Promise<void>;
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
  return webNotebook(folder, onHandle);
}

export async function webNotebook(folder: DirectoryHandle, onHandle?: (file: OpenedMarkdown, handle: EditableFile) => Promise<OpenedMarkdown>): Promise<NotebookFolder> {
  const handles = new Map<string, DirectoryHandle | EditableFile>();
  const locations = new Map<string, { parent: DirectoryHandle; name: string }>();
  const scan = async (raw: NotebookScanOptions, signal: AbortSignal) => {
    const options = notebookOptions(raw);
    const files: NotebookFile[] = [];
    let visited = 0, limited = false;
    handles.clear(); locations.clear();
    async function list(directory: DirectoryHandle, parent: string, depth: number) {
      for await (const entry of directory.values()) {
        if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
        if (++visited > options.maximum) { limited = true; return; }
        if (!options.hidden && entry.name.startsWith('.')) continue;
        const path = parent + entry.name;
        if (options.excluded.some(excluded => path === excluded || path.startsWith(excluded + '/'))) continue;
        handles.set(path, entry);
        locations.set(path, { parent: directory, name: entry.name });
        if (entry.kind === 'directory') {
          files.push({ id: path, path, kind: 'directory' });
          if (depth < options.depth) await list(entry, path + '/', depth + 1); else limited = true;
        } else if (/\.(md|markdown|mdown|mkd|mkdn|mdwn|mdtxt|mdtext|workbook|txt|log|csv|org|adoc|json|yaml|yml|toml|ini|ics|vcf|py|js|ts|kt|java|rs|go|sh|tex)$/i.test(entry.name) || !entry.name.includes('.')) files.push({ id: path, path, kind: 'file' });
        if (limited && visited >= options.maximum) return;
      }
    }
    await list(folder, '', 0);
    notebook.files = files; notebook.limited = limited;
    return { files, limited };
  };
  async function parentOf(path: string) {
    const parts = notebookPath(path).split('/'), name = parts.pop()!;
    let parent = folder;
    for (const part of parts) {
      if (!parent.getDirectoryHandle) throw new Error('UNSUPPORTED');
      parent = await parent.getDirectoryHandle(part);
    }
    return { parent, name };
  }
  const readEntry = async (id: string) => {
    const entry = handles.get(id);
    if (!entry || entry.kind !== 'file') throw new Error('FILE_MISSING');
    return fileBytes(entry);
  };
  async function exists(parent: DirectoryHandle, name: string) {
    // Let the provider resolve its actual case/normalization rules. Enumeration
    // spelling is not an existence check on a case-insensitive filesystem.
    if (parent.getFileHandle && parent.getDirectoryHandle) {
      try { return await parent.getFileHandle(name); }
      catch (error) { if (!(error instanceof DOMException) || !['NotFoundError', 'TypeMismatchError'].includes(error.name)) throw error; }
      try { return await parent.getDirectoryHandle(name); }
      catch (error) { if (!(error instanceof DOMException) || !['NotFoundError', 'TypeMismatchError'].includes(error.name)) throw error; }
      return null;
    }
    for await (const entry of parent.values()) if (entry.name === name) return entry;
    return null;
  }
  async function copy(entry: DirectoryHandle | EditableFile, parent: DirectoryHandle, name: string, replace: boolean, budget: { bytes: number; entries: number }, depth = 0): Promise<void> {
    if (depth > 20 || ++budget.entries > 10000) throw new Error('TOO_LARGE');
    const target = await exists(parent, name);
    if (target && (!replace || entry.kind === 'directory' || target.kind !== 'file')) throw new Error('EXISTS');
    if (entry.kind === 'directory') {
      if (!parent.getDirectoryHandle) throw new Error('UNSUPPORTED');
      const next = await parent.getDirectoryHandle(name, { create: true });
      for await (const child of entry.values()) await copy(child, next, child.name, false, budget, depth + 1);
    } else {
      const source = await entry.getFile();
      if (source.size > 64 * 1024 * 1024 || (budget.bytes += source.size) > 256 * 1024 * 1024) throw new Error('TOO_LARGE');
      if (!parent.getFileHandle) throw new Error('UNSUPPORTED');
      const bytes = new Uint8Array(await source.arrayBuffer());
      const destination = await parent.getFileHandle(name, { create: true });
      if (entry.isSameEntry && await entry.isSameEntry(destination)) throw new Error('SAME_SOURCE');
      const writer = await destination.createWritable();
      try { await writer.write(bytes); await writer.close(); } catch (error) { await writer.abort().catch(() => undefined); throw error; }
      if (!sameFileBytes(bytes, new Uint8Array(await (await destination.getFile()).arrayBuffer())) || !sameFileBytes(bytes, new Uint8Array(await (await entry.getFile()).arrayBuffer()))) throw new Error('VERIFY_FAILED');
    }
  }
  const notebook: NotebookFolder = {
    name: folder.name, files: [], refresh: scan,
    read: async id => decodeTextFile((await readEntry(id)).bytes).text,
    open: async id => {
      const handle = handles.get(id);
      if (!handle || handle.kind !== 'file') return null;
      const file = await openHandle(handle);
      return onHandle ? onHandle(file, handle) : file;
    },
    info: async id => {
      const { bytes } = await readEntry(id);
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      return { size: bytes.length, sha256: [...hash].map(byte => byte.toString(16).padStart(2, '0')).join('') };
    },
    ...(folder.getFileHandle && folder.getDirectoryHandle && folder.removeEntry ? { mutate: async (command: NotebookMutation) => {
      const results: NotebookMutationResult[] = [];
      const ids = command.action === 'file' || command.action === 'directory' ? [''] : command.ids;
      for (const id of ids) {
        let path = command.target;
        try {
          if (command.action === 'file' || command.action === 'directory') {
            path = notebookPath(path);
            const { parent, name } = await parentOf(path);
            if (await exists(parent, name)) throw new Error('EXISTS');
            if (command.action === 'directory') await parent.getDirectoryHandle!(name, { create: true });
            else {
              const handle = await parent.getFileHandle!(name, { create: true });
              const writer = await handle.createWritable();
              try { await writer.write(new TextEncoder().encode(command.text ?? '')); await writer.close(); } catch (error) { await writer.abort().catch(() => undefined); throw error; }
            }
          } else {
            const source = handles.get(id);
            if (!source) throw new Error('FILE_MISSING');
            // Source IDs came from the provider. Never trim or reinterpret them.
            const original = locations.get(id);
            if (!original) throw new Error('FILE_MISSING');
            if (command.action === 'delete') {
              path = id;
              await original.parent.removeEntry!(original.name, { recursive: !!command.recursive });
            } else {
              path = notebookPath(command.target + (ids.length > 1 ? '/' + source.name : ''));
              if (path === id || path.startsWith(id + '/')) throw new Error('SAME_SOURCE');
              const { parent, name } = await parentOf(path);
              if (source.kind === 'directory' && (command.action === 'rename' || command.action === 'move')) {
                if (!source.move) throw new Error('DIRECTORY_MOVE_UNSUPPORTED');
                if (await exists(parent, name)) throw new Error('EXISTS');
                await source.move(parent, name);
                results.push({ id, path, status: 'ok' }); continue;
              }
              await copy(source, parent, name, !!command.replace, { bytes: 0, entries: 0 });
              if (command.action === 'rename' || command.action === 'move') {
                // Directory moves require a provider-native atomic operation: a
                // recursive snapshot cannot prove that no new file was added.
                if (source.kind === 'directory') throw new Error('DIRECTORY_COPY_ONLY');
                await original.parent.removeEntry!(original.name);
              }
            }
          }
          results.push({ id, path, status: 'ok' });
        } catch (error) { const reason = error instanceof Error ? error.message : 'FAILED'; results.push({ id, path, status: reason === 'EXISTS' ? 'exists' : 'error', error: reason }); }
      }
      return results;
    } } : {}),
  };
  await scan(defaultNotebookScan, new AbortController().signal);
  return notebook;
}
