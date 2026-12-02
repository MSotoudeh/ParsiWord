import type { ExportSettings } from './document-model';
import type { LlmTransport } from './llm-api';
import type { AppearanceSettings } from './appearance';

export type OpenedMarkdown = {
  name: string;
  text: string;
  docId?: string;
  settings?: ExportSettings;
  sourceName?: string;
  startEditing?: boolean;
  saveOriginal?: (markdown: string) => Promise<'saved' | 'conflict'>;
};

export type NotebookFile = { id: string; path: string };
export type NotebookFolder = { name: string; files: NotebookFile[]; open: (id: string) => Promise<OpenedMarkdown | null> };

export type DocumentSnapshot = { markdown: string; dirty: boolean };
export type SaveFormat = { label: string; extension: string; mime: string };
export type HostCommand = 'source' | 'preview' | 'diff' | 'stagedDiff' | 'nativeDiff' | 'nativeStagedDiff' | 'save' | 'undo' | 'redo' | 'new';
export type DocumentViewMode = 'combined' | 'source' | 'rendered';
export type EditorAction = 'find' | 'replace' | 'goToLine' | 'findNext' | 'findPrevious';
export type { DocumentComparison } from './markdown-diff';
import type { DocumentComparison } from './markdown-diff';

/** Environment services. The shared workspace never imports a host SDK. */
export interface EditorHost {
  kind: 'web' | 'native' | 'vscode';
  version: string;
  asset?: (path: string) => string;
  /** Resolve a Markdown image URL relative to this document's environment. */
  resolveImage?: (source: string) => Promise<string | null>;
  /** Read export image bytes through the host, outside webview fetch/CORS. */
  readImage?: (source: string) => Promise<{ bytes: Uint8Array; mimeType?: string }>;
  requestLlm?: LlmTransport;
  nativeFonts?: boolean;
  fontResource?: (url: string) => Promise<Uint8Array>;
  saveBytes?: (bytes: Uint8Array, filename: string, format: SaveFormat) => Promise<boolean>;
  openMarkdown?: () => Promise<OpenedMarkdown | null>;
  openNotebook?: () => Promise<NotebookFolder | null>;
  openEditableFile?: () => Promise<OpenedMarkdown | null>;
  subscribeIncomingFile?: (listener: (file: OpenedMarkdown) => void, onError: () => void) => () => void;
  /** Follow a preview link using this document's host, outside the editor webview. */
  openLink?: (href: string) => Promise<void>;
  localDocuments?: () => Promise<{ docId: string; markdown: string; settings: ExportSettings; sourceName?: string; updatedAt: number }[]>;
  initial?: { docId?: string; markdown: string; settings: ExportSettings; dirty: boolean; viewMode?: DocumentViewMode; recovery?: 'oversize' };
  documentChanged?: (markdown: string) => void;
  compositionChanged?: (composing: boolean) => void;
  subscribeDocument?: (listener: (snapshot: DocumentSnapshot) => void) => () => void;
  settingsChanged?: (settings: ExportSettings) => void;
  persistDraft?: (draft: { docId?: string; sourceName?: string; markdown: string; settings: ExportSettings }) => void | Promise<void>;
  command?: (command: HostCommand) => void;
  locale?: 'fa' | 'en';
  localeChanged?: (locale: 'fa' | 'en') => void;
  appearanceChanged?: (settings: AppearanceSettings) => void;
  readOnly?: boolean;
  comparison?: DocumentComparison;
  subscribeComparison?: (listener: (comparison: DocumentComparison | undefined) => void) => () => void;
  navigateComparison?: (index: number) => void;
  subscribeComparisonNavigation?: (listener: (index: number) => void) => () => void;
  subscribeEditorAction?: (listener: (action: EditorAction) => void) => () => void;
}

let host: EditorHost = { kind: 'web', version: '0.4.7' };
export function configureHost(next: EditorHost): void { host = next; }
export function editorHost(): EditorHost { return host; }

/** WebView versions before crypto.randomUUID still provide secure random bytes. */
export function newDocumentId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
