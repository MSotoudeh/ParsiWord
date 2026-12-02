import type { InkRecord, InkStroke } from './ink-model';
import type { ExportSettings } from './document-model';
import type { LlmTransport } from './llm-api';
import type { NotebookScanOptions, NotebookMutation, NotebookMutationResult } from './notebook';
import type { AppearanceSettings } from './appearance';

export type OpenedMarkdown = {
  name: string;
  text: string;
  docId?: string;
  settings?: ExportSettings;
  sourceName?: string;
  sourceId?: string;
  connected?: boolean;
  diskText?: string;
  readOriginal?: () => Promise<OpenedMarkdown>;
  startEditing?: boolean;
  saveOriginal?: (markdown: string) => Promise<'saved' | 'conflict'>;
};

export type NotebookFile = { id: string; path: string; kind?: 'file' | 'directory'; size?: number; modified?: number };
export type NotebookFolder = { name: string; files: NotebookFile[]; open: (id: string) => Promise<OpenedMarkdown | null>;
  limited?: boolean;
  refresh?: (options: NotebookScanOptions, signal: AbortSignal) => Promise<{ files: NotebookFile[]; limited: boolean }>;
  read?: (id: string) => Promise<string>;
  mutate?: (command: NotebookMutation) => Promise<NotebookMutationResult[]>;
  info?: (id: string) => Promise<{ size: number; sha256: string }>;
};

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
  ink?: {
    list: (docId: string) => Promise<InkRecord[]>;
    save: (docId: string, record: InkRecord, fallback: { markdown: string; settings: ExportSettings }) => Promise<void>;
    remove: (docId: string, id: string) => Promise<void>;
  };
  captureNativeInk?: (strokes: InkStroke[], session: string) => Promise<InkStroke[] | null>;
  clearNativeInk?: (session: string) => Promise<void>;
  handwriting?: { download: (language: 'fa' | 'en') => Promise<void>; recognize: (strokes: InkStroke[], language: 'fa' | 'en') => Promise<string[]> };
  screenPrivacy?: { get: () => Promise<boolean>; set: (enabled: boolean) => Promise<void> };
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
  listFileRecoveries?: () => Promise<{ id: string; name: string; timestamp: number }[]>;
  openFileRecovery?: (id: string) => Promise<OpenedMarkdown | null>;
  setDocumentFavorite?: (docId: string, favorite: boolean) => Promise<void>;
  documentOpened?: (docId: string) => Promise<void>;
  reconnectSource?: (sourceId: string) => Promise<OpenedMarkdown | null>;
  localDocuments?: () => Promise<{ docId: string; markdown: string; settings: ExportSettings; sourceName?: string; sourceId?: string; diskText?: string; favorite?: boolean; openedAt?: number; openCount?: number; updatedAt: number }[]>;
  initial?: { docId?: string; sourceName?: string; sourceId?: string; diskText?: string; markdown: string; settings: ExportSettings; dirty: boolean; viewMode?: DocumentViewMode; recovery?: 'oversize' };
  documentChanged?: (markdown: string) => void;
  compositionChanged?: (composing: boolean) => void;
  subscribeDocument?: (listener: (snapshot: DocumentSnapshot) => void) => () => void;
  settingsChanged?: (settings: ExportSettings) => void;
  restoreDocuments?: (documents: { markdown: string; settings: ExportSettings; ink?: InkRecord[] }[]) => Promise<void>;
  preserveDraft?: (draft: { markdown: string; settings: ExportSettings }) => Promise<void>;
  persistDraft?: (draft: { docId?: string; sourceName?: string; sourceId?: string; diskText?: string; markdown: string; settings: ExportSettings }) => void | Promise<void>;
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
