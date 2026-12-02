import { isTauri, invoke } from '@tauri-apps/api/core';
import { DocumentLibrary } from './document-library';
import { configureHost, editorHost, newDocumentId, LlmError, type LlmHttpResponse } from '@parsiword/core/host';
import { ParsiWordError } from '@parsiword/core/errors';
import { openMarkdown, saveNativeBytes } from './files';
import { loadDraft, persistDraft } from './drafts';
import { isAndroidHost, pickAndroidDocument, pickAndroidNotebook, subscribeAndroidDocuments } from './android-documents';
import { hasEditableFilePicker, hasNotebookPicker, openEditableFile, openWebNotebook } from './source-files';
import { version } from '../package.json';

configureHost({
  kind: isTauri() ? 'native' : 'web', version,
  initial: { ...loadDraft(/\/en(?:\/index\.html|\/)?$/.test(location.pathname) ? 'en' : 'fa'), dirty: false },
  persistDraft,
  ...(!isTauri() && hasEditableFilePicker() ? { openEditableFile } : {}),
  ...(!isTauri() && hasNotebookPicker() ? { openNotebook: openWebNotebook } : {}),
  nativeFonts: isTauri(),
  ...(isTauri() ? {
    openMarkdown: isAndroidHost() ? pickAndroidDocument : openMarkdown,
    ...(isAndroidHost() ? { subscribeIncomingFile: subscribeAndroidDocuments, openNotebook: pickAndroidNotebook } : {}),
    saveBytes: saveNativeBytes,
    requestLlm: async (request, signal) => {
      if (signal.aborted) throw new LlmError('cancelled');
      const requestId = newDocumentId();
      const abort = () => { void invoke('llm_api_cancel', { requestId }).catch(() => undefined); };
      signal.addEventListener('abort', abort, { once: true });
      try { return await invoke<LlmHttpResponse>('llm_api_request', { requestId, request }); }
      catch (code) { throw new LlmError(code === 'LLM_TOO_LARGE' ? 'too-large' : code === 'LLM_CANCELLED' ? 'cancelled' : code === 'LLM_CONFIG' ? 'config' : 'network'); }
      finally { signal.removeEventListener('abort', abort); }
    },
    fontResource: async (url: string) => {
      try { return new Uint8Array(await invoke<ArrayBuffer>('google_font_request', { url })); }
      catch (cause) {
        // The Rust IPC command returns these exact codes, not a display message.
        throw new ParsiWordError(cause === 'FONT_TOO_LARGE' ? 'FONT_TOO_LARGE' : 'FONT_NETWORK', { cause });
      }
    },
  } : {}),
});

// Finish recovery before mounting the editor, so starter text never overwrites a recovered document.
export const hostReady = (async () => {
  try {
    const library = await DocumentLibrary.open(indexedDB, localStorage);
    const active = await library.active();
    const current = editorHost();
    configureHost({ ...current,
      initial: active ? { docId: active.docId, markdown: active.markdown, settings: active.settings, dirty: false } : current.initial,
      localDocuments: () => library.list(),
      persistDraft: draft => library.save({ ...draft, docId: draft.docId ?? newDocumentId() }),
    });
  } catch {
    // Legacy synchronous persistence remains available when IndexedDB is unavailable.
    // An unreadable journal is retained and writes are blocked to avoid losing recovery data.
    let journal = true;
    try { journal = !!localStorage.getItem('parsiword-document-journal-v1'); } catch { /* Report persistence failure in editor. */ }
    if (journal) configureHost({ ...editorHost(), persistDraft: () => { throw new Error('Document recovery required'); } });
  }
})();
