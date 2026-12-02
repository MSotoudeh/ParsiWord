import type { OpenedMarkdown } from '@parsiword/core/host';
import type { DocumentLibrary, SourceBinding } from './document-library';
import type { EditableFile } from './source-files';
import { reopenWebFile } from './source-files';
import { reopenAndroidDocument } from './android-documents';

export class SourceRegistry {
  constructor(private library: DocumentLibrary) {}
  private decorate(file: OpenedMarkdown, binding: SourceBinding): OpenedMarkdown {
    return { ...file, sourceId: binding.sourceId, docId: binding.docId,
      readOriginal: async () => {
        if (!file.readOriginal) throw new Error('Source cannot be refreshed');
        return this.decorate(await file.readOriginal(), binding);
      },
    };
  }
  private async restoreDraft(file: OpenedMarkdown, binding: SourceBinding) {
    const connected = this.decorate(file, binding);
    const previous = await this.library.document(binding.docId);
    if (!previous) return connected;
    if (previous.diskText !== undefined && previous.markdown !== previous.diskText) {
      return { ...connected, text: previous.markdown, name: previous.settings.title, settings: previous.settings,
        diskText: previous.diskText, connected: file.text === previous.diskText, saveOriginal: file.text === previous.diskText ? connected.saveOriginal : undefined };
    }
    return { ...connected, settings: previous.settings, name: previous.settings.title };
  }
  async web(file: OpenedMarkdown, handle: EditableFile): Promise<OpenedMarkdown> {
    if (!handle.isSameEntry) return file; // A nonstandard picker cannot promise durable identity.
    let binding: SourceBinding;
    try { binding = await this.library.bindSource('web', handle, async previous => {
      try { return await handle.isSameEntry!(previous as EditableFile); } catch { return false; }
    }); } catch { return file; } // In-place saving still works if handle storage is unavailable.
    return this.restoreDraft(file, binding);
  }
  async android(file: OpenedMarkdown | null): Promise<OpenedMarkdown | null> {
    if (!file?.sourceId) return file;
    const id = file.sourceId;
    let binding: SourceBinding;
    try { binding = await this.library.bindSource('android', id, async previous => previous === id); }
    catch { return { ...file, sourceId: undefined }; }
    return this.restoreDraft(file, binding);
  }
  async reconnect(sourceId: string): Promise<OpenedMarkdown | null> {
    const binding = this.library.source(sourceId);
    if (!binding) throw new Error('Source missing');
    // The browser permission request is reached directly from the user gesture,
    // without an intervening database transaction.
    const file = binding.kind === 'web' ? await reopenWebFile(binding.locator as EditableFile)
      : await reopenAndroidDocument(String(binding.locator));
    return file ? this.decorate(file, binding) : null;
  }
}
