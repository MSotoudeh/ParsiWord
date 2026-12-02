import { invoke, isTauri } from '@tauri-apps/api/core';
import type { NotebookFolder, NotebookFile, OpenedMarkdown } from '@parsiword/core/host';
import { decodeTextFile, encodeTextFile } from '@parsiword/core/document';

type Payload = { newNote?: boolean; id?: string; name?: string; body?: string };

export const isAndroidHost = () => isTauri() && /Android/i.test(navigator.userAgent);

function documentFrom({ id, name, body, newNote }: Payload): OpenedMarkdown | null {
  if (newNote) return { name: /^fa/i.test(document.documentElement.lang) ? 'یادداشت سریع' : 'Quick note', text: '', startEditing: true };
  if (!name || body === undefined) return null;
  const { text, encoding } = decodeTextFile(Uint8Array.from(atob(body), char => char.charCodeAt(0)));
  let base = body;
  return {
    name: name.replace(/\.(md|markdown|mdown|mkd|txt)$/i, '').slice(0, 90),
    text,
    sourceName: name,
    saveOriginal: id ? async markdown => {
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
