import { invoke, isTauri } from '@tauri-apps/api/core';
import type { NotebookFolder, NotebookFile, OpenedMarkdown } from '@parsiword/core/host';
import { decodeTextFile, encodeTextFile } from '@parsiword/core/document';

type Payload = { newNote?: boolean; id?: string; durable?: boolean; writable?: boolean; name?: string; body?: string };

export const isAndroidHost = () => isTauri() && /Android/i.test(navigator.userAgent);

function documentFrom({ id, durable, writable, name, body, newNote }: Payload): OpenedMarkdown | null {
  if (newNote) return { name: /^fa/i.test(document.documentElement.lang) ? 'یادداشت سریع' : 'Quick note', text: '', startEditing: true };
  if (!name || body === undefined) return null;
  const { text, encoding } = decodeTextFile(Uint8Array.from(atob(body), char => char.charCodeAt(0)));
  let base = body;
  return {
    name: name.replace(/\.(md|markdown|mdown|mkd|txt)$/i, '').slice(0, 90),
    text,
    sourceName: name,
    connected: true,
    sourceId: durable ? id : undefined,
    diskText: text,
    readOriginal: id ? async () => {
      const refreshed = documentFrom(await invoke<Payload>('reopen_android_document', { id }));
      if (!refreshed) throw new Error('Source missing');
      return refreshed;
    } : undefined,
    saveOriginal: id && writable ? async markdown => {
      const bytes = encodeTextFile(markdown, encoding);
      let binary = '';
      for (let offset = 0; offset < bytes.length; offset += 8192) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
      }
      const next = btoa(binary);
      const { status } = await invoke<{ status: 'conflict' | 'saved' }>('save_android_document', { id, base, body: next });
      if (status === 'saved') base = next;
      return status;
    } : undefined,
  };
}

export async function pickAndroidDocument() {
  return documentFrom(await invoke<Payload>('pick_android_document'));
}

export function subscribeAndroidDocuments(listener: (file: OpenedMarkdown) => void, onError: () => void) {
  let active = true;
  let draining = false;
  const drain = async () => {
    if (draining || document.hidden) return;
    draining = true;
    try {
      while (active) {
        const file = documentFrom(await invoke<Payload>('next_android_document'));
        if (!file || !active) break;
        listener(file);
      }
    } catch {
      if (active) onError();
    } finally {
      draining = false;
    }
  };
  const timer = window.setInterval(() => { void drain(); }, 1500);
  document.addEventListener('visibilitychange', drain);
  void drain();
  return () => {
    active = false;
    clearInterval(timer);
    document.removeEventListener('visibilitychange', drain);
  };
}

export async function pickAndroidNotebook(): Promise<NotebookFolder | null> {
  const { name, files } = await invoke<{ name?: string; files?: NotebookFile[] }>('pick_android_notebook');
  if (!name || !files) return null;
  return {
    name,
    files,
    open: async id => documentFrom(await invoke<Payload>('open_android_notebook_file', { id })),
  };
}

export async function reopenAndroidDocument(id: string) {
  return documentFrom(await invoke<Payload>('reopen_android_document', { id }));
}

export async function listAndroidFileRecoveries() {
  const { files } = await invoke<{ files: { id: string; name: string; timestamp: number }[] }>('android_file_recoveries');
  return files;
}
export async function openAndroidFileRecovery(id: string) {
  const file = documentFrom(await invoke<Payload>('open_android_file_recovery', { id }));
  return file ? { ...file, sourceName: undefined, docId: `file-recovery:${id}` } : null;
}
