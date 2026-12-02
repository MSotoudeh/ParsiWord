import { invoke, isTauri } from '@tauri-apps/api/core';
import type { NotebookFolder, NotebookFile, OpenedMarkdown } from '@parsiword/core/host';
import { decodeTextFile, encodeTextFile } from '@parsiword/core/document';
import { validateInk, type InkStroke } from '@parsiword/core/host';

type Payload = { newNote?: boolean; id?: string; durable?: boolean; writable?: boolean; name?: string; body?: string };

export const isAndroidHost = () => isTauri() && /Android/i.test(navigator.userAgent);

export const androidInk = {
  clear: async (session: string) => { await invoke('android_remove_ink', { session }); },
  capture: async (strokes: InkStroke[], session: string) => {
    const result = await invoke<{ strokes?: unknown }>('android_capture_ink', { body: JSON.stringify(strokes), session });
    if (!result.strokes) return null;
    return validateInk({ version: 1, id: 'native', label: '', preview: 'data:image/png;base64,AAAA', anchor: null, modified: Date.now(), strokes: result.strokes }).strokes;
  },
  download: async (language: 'fa' | 'en') => { await invoke('android_download_ink_model', { language }); },
  recognize: async (strokes: InkStroke[], language: 'fa' | 'en') => {
    const { candidates } = await invoke<{ candidates: unknown }>('android_recognize_ink', { body: JSON.stringify(strokes), language });
    if (!Array.isArray(candidates) || candidates.length > 5 || candidates.some(text => typeof text !== 'string' || text.length > 10000)) throw new Error('INK_INVALID');
    return candidates as string[];
  },
};
export const androidPrivacy = {
  get: async () => (await invoke<{ enabled: boolean }>('android_privacy_state')).enabled,
  set: async (enabled: boolean) => { await invoke('android_screen_privacy', { enabled }); },
};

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
  const { name, files, limited, writable, selection } = await invoke<{ name?: string; files?: NotebookFile[]; limited?: boolean; writable?: boolean; selection?: string }>('pick_android_notebook');
  if (!name || !files || !selection) return null;
  return {
    name, files, limited,
    refresh: async (options, signal) => {
      const abort = () => { void invoke('android_notebook_cancel', { selection }).catch(() => undefined); };
      signal.addEventListener('abort', abort, { once: true });
      try { return await invoke<{ files: NotebookFile[]; limited: boolean }>('android_notebook_scan', { body: JSON.stringify(options), selection }); }
      finally { signal.removeEventListener('abort', abort); }
    },
    read: async id => { const payload = await invoke<Payload>('android_notebook_read', { id, selection }); if (!payload.body) return ''; return decodeTextFile(Uint8Array.from(atob(payload.body), char => char.charCodeAt(0))).text; },
    info: id => invoke('android_notebook_info', { id, selection }),
    ...(writable ? { mutate: async (command: import('@parsiword/core/host').NotebookMutation) => (await invoke<{ results: import('@parsiword/core/host').NotebookMutationResult[] }>('android_notebook_mutate', { body: JSON.stringify(command), selection })).results } : {}),
    open: async id => documentFrom(await invoke<Payload>('open_android_notebook_file', { id, selection })),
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
