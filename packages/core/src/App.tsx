import { useLocale } from './locale';
import { createPortal } from 'react-dom';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { editorHost, newDocumentId, type DocumentComparison, type EditorHost, type DocumentViewMode, type OpenedMarkdown } from './host';
import type { Editor } from '@tiptap/react';
import { DraftShelf, readArchivedDrafts, writeArchivedDrafts, type ArchivedDraft } from './DraftShelf';
import { SpecialDocument } from './SpecialDocument';
import { detectTextFormat, textFormats, type TextFormat } from './text-formats';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { TextTools } from './TextTools';
import { WorkspaceTransfer } from './WorkspaceTransfer';
import { FileRecoveries } from './FileRecoveries';
import { FileConflictDialog, type FileConflict } from './FileConflictDialog';
import { LlmApiDialog } from './LlmApiDialog';
import { ConnectorDialog } from './ConnectorDialog';
import { proposedMarkdown, type AiEditSnapshot } from './ai-edit';
import { LocalDocuments } from './LocalDocuments';
import { NotebookDialog } from './NotebookDialog';
import { InkPad } from './InkPad';
import { ScreenPrivacy } from './ScreenPrivacy';
import { ReaderAppearanceControl, loadReaderAppearance } from './ReaderAppearance';
import { ReaderTasks } from './ReaderTasks';
import { ReaderOutline } from './ReaderOutline';
import { applyTextareaEdit, decodeTextFile, MAX_TEXT_FILE_BYTES, textareaToSourceOffset } from './text-file';
import { EditorSearch, type SearchRequest } from './EditorSearch';
import { compareMarkdown } from './markdown-diff';
import { DiffToolbar } from './DiffToolbar';
import { useDisplayTheme } from './display-theme';
import { DocumentSession, type MutationOrigin } from './document-session';
import { MAX_MARKDOWN_LENGTH } from './document-limits';
import { Button } from '@/components/ui/button';
import { AiPromptButton } from './AiPromptButton';
import { replaceMarkdown } from './replace-markdown';
import { EditablePreview } from './EditablePreview';
import { LocalImageBaseControl, useLocalImageBase } from './LocalImageBase';
import { MarkdownSourceEditor } from './MarkdownSourceEditor';
import { WorkspacePanels } from './WorkspacePanels';
import { BrandHeader, DocumentHeading, ExportSettingsDialog, IntroControls, MobileViewSwitch, SourceToolbar } from './AppControls';
import { usePreviewScroll } from './use-preview-scroll';
import { useLinkedSelection } from './use-linked-selection';
import type { RichSourceDocument } from './rich-source';
import { errorMessage, errorMessages } from './errors';
import defaultDocument from './default-document.md?raw';

import { BookOpen, CheckCheck, ChevronDown, Code2, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import { exportPreparedWord, safeFilename } from './adapters/word';
import { markdownContext } from './markdown';
import { defaultSettings, type ExportSettings } from './document-model';
import { openMarkdown, saveDocx, saveMarkdown, savePdf, saveHtml } from './adapters/files';
import { activateFont, documentFonts, fontError } from './adapters/fonts';
import { Badge } from '@/components/ui/badge';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Toaster } from '@/components/ui/sonner';
import { toast } from 'sonner';
import '@fontsource/vazirmatn/400.css';
import '@fontsource/vazirmatn/500.css';
import '@fontsource/vazirmatn/600.css';
import '@fontsource/vazirmatn/700.css';
import '@fontsource-variable/geist';

const SampleLibraryLauncher = import.meta.env.VITE_SAMPLE_LIBRARY === 'false' ? null : lazy(() => import('./sample-library/SampleLibraryLauncher'));

function App({ host, mode, embedded = false, instanceId, controlsTarget, displaySettings }: { host?: EditorHost; mode?: DocumentViewMode; embedded?: boolean; instanceId?: string; controlsTarget?: HTMLElement | null; displaySettings?: ExportSettings } = {}) {
  const { t, dir, number, locale } = useLocale();
  const platform = host ?? editorHost();
  const localImages = useLocalImageBase(platform.kind === 'web');
  const shell = useRef<HTMLDivElement>(null);
  const elementId = (id: string) => instanceId ? `${id}-${instanceId}` : id;
  const displayTheme = useDisplayTheme(platform.kind);
  const [initial] = useState(() => platform.initial ?? { markdown: defaultDocument, settings: { ...defaultSettings, title: locale === 'en' ? 'My note' : defaultSettings.title } });
  const [docId, setDocId] = useState(() => ('docId' in initial ? initial.docId : undefined) ?? newDocumentId());
  const activeDocId = useRef(docId);
  const [session] = useState(() => new DocumentSession(initial.markdown, initial.settings));
  const { markdown, settings, composing } = useSyncExternalStore(session.subscribe, session.getSnapshot);
  useLayoutEffect(() => {
    if (!displaySettings) return;
    session.update('title', displaySettings.title);
    session.update('direction', displaySettings.direction);
    session.update('fontFamily', displaySettings.fontFamily);
    session.update('fontSize', displaySettings.fontSize);
    session.update('alignmentOnly', displaySettings.alignmentOnly);
  }, [displaySettings, session]);
  const [comparison, setComparison] = useState<DocumentComparison | undefined>(platform.comparison);
  const [changeIndex, setChangeIndex] = useState(0);
  const [search, setSearch] = useState<SearchRequest | null>(null);
  const [richEditor, setRichEditor] = useState<Editor | null>(null);
  const [retainHistory, setRetainHistory] = useState(false);
  const [reading, setReading] = useState(false);
  const [readingAppearance, setReadingAppearance] = useState(loadReaderAppearance);
  const [initialFile] = useState<OpenedMarkdown | null>(() => platform.initial?.sourceName ? { name: initial.settings.title, text: initial.markdown, sourceName: platform.initial.sourceName, sourceId: platform.initial.sourceId, diskText: platform.initial.diskText } : null);
  const [sourceFile, setSourceFile] = useState<OpenedMarkdown | null>(initialFile);
  const [fileConflict, setFileConflict] = useState<FileConflict | null>(null);
  const [sourceBusy, setSourceBusy] = useState(false);
  const [format, setFormat] = useState<TextFormat>(() => detectTextFormat(platform.initial?.sourceName ?? ''));
  useEffect(() => {
    let next = detectTextFormat(sourceFile?.sourceName ?? '');
    try { const saved = localStorage.getItem(`parsiword-format:${docId}`); if (textFormats.includes(saved as TextFormat)) next = saved as TextFormat; } catch { /* Use detection. */ }
    setFormat(next);
  }, [docId, sourceFile?.sourceName]);
  const [diskText, setDiskTextState] = useState<string | null>(platform.initial?.diskText ?? null);
  const diskTextRef = useRef(diskText);
  const setDiskText = (text: string | null) => { diskTextRef.current = text; setDiskTextState(text); };
  const [diskState, setDiskState] = useState<'idle' | 'saving' | 'conflict' | 'error'>('idle');
  const diskSaving = useRef(false);
  const currentFile = useRef<OpenedMarkdown | null>(initialFile);
  const documentIdentity = useRef(Symbol());
  const readOnly = !!platform.readOnly || reading;
  const diff = useMemo(() => comparison ? comparison.side === 'original' ? compareMarkdown(markdown, comparison.other) : compareMarkdown(comparison.other, markdown) : undefined, [markdown, comparison]);
  const diffSide = comparison && diff?.[comparison.side];
  const oversized = markdown.length > MAX_MARKDOWN_LENGTH;
  const viewMode = oversized ? 'source' : reading ? 'rendered' : mode ?? (platform.kind === 'vscode' ? platform.initial?.viewMode ?? 'combined' : 'combined');
  const setMarkdown = useCallback((next: string | ((previous: string) => string), origin: Exclude<MutationOrigin, 'host'> = 'source') => {
    if (platform.readOnly) return false;
    const previous = session.getSnapshot().markdown;
    const value = typeof next === 'function' ? next(previous) : next;
    if (!session.change(value, origin)) {
      setNotice({ text: locale === 'en' ? 'Markdown exceeds the 500,000-character editing limit. Shorten the text before adding more.' : 'متن Markdown از حد ۵۰۰ هزار نویسه بیشتر می‌شود. پیش از افزودن متن، بخشی از آن را کوتاه کن.', error: true });
      return false;
    }
    if (value !== previous) { setSaved(false); platform.documentChanged?.(value); }
    return true;
  }, [platform, session, locale]);
  const onCompositionChange = useCallback((composing: boolean) => {
    session.composition(composing);
    platform.compositionChanged?.(composing);
  }, [platform, session]);
  const [editingView, setEditingView] = useState<'edit' | 'preview'>(viewMode === 'rendered' ? 'preview' : 'edit');
  const editingViewRef = useRef(editingView);
  const [inactiveSource, setInactiveSource] = useState(initial.markdown);
  const [previewMarkdown, setPreviewMarkdown] = useState(initial.markdown);
  const [sheet, setSheet] = useState<'settings' | 'fonts' | null>(null);
  const [busy, setBusy] = useState(false);
  const exporting = useRef(false);
  const [saved, setSaved] = useState(!platform.initial?.dirty);
  const [storageError, setStorageError] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [previous, setPrevious] = useState<{ markdown: string; title: string; file: OpenedMarkdown | null; disk: string | null; docId: string; settings: ExportSettings } | null>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const preview = useRef<HTMLDivElement>(null);
  const findInReading = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!reading || oversized) return;
    const page = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const target = event.target instanceof Element ? event.target : null;
      if (event.key !== 'PageDown' && event.key !== 'PageUp' || target?.closest('input, textarea, [role="dialog"]')) return;
      const panel = preview.current;
      const direction = event.key === 'PageDown' ? 1 : -1;
      event.preventDefault();
      if (panel && panel.scrollHeight > panel.clientHeight + 1 && getComputedStyle(panel).overflowY === 'auto') {
        panel.scrollBy({ top: direction * panel.clientHeight * 0.88 });
      } else {
        window.scrollBy({ top: direction * window.innerHeight * 0.88 });
      }
    };
    document.addEventListener('keydown', page);
    return () => document.removeEventListener('keydown', page);
  }, [reading, oversized]);
  const richSource = useRef<RichSourceDocument | null>(null);
  const onRichEditor = useCallback((editor: Editor | null, source?: RichSourceDocument) => {
    richSource.current = editor ? source ?? null : null;
    setRichEditor(editor);
  }, []);
  const input = useRef<HTMLInputElement>(null);
  const { mobileView, selectView, activateView } = usePreviewScroll(editor, preview, markdown, previewMarkdown, viewMode);
  useEffect(() => platform.subscribeComparison?.(value => { setComparison(value); setChangeIndex(0); }), [platform]);
  useEffect(() => platform.subscribeComparisonNavigation?.(index => {
    if (!diffSide?.anchors.length) return;
    const next = Math.max(0, Math.min(index, diffSide.anchors.length - 1));
    setChangeIndex(next);
    const offset = diffSide.anchors[next];
    requestAnimationFrame(() => {
      let target: Element | undefined;
      if (viewMode === 'rendered' || (viewMode === 'combined' && mobileView === 'preview')) {
        const blocks = [...(preview.current?.querySelectorAll('[data-source-start]') ?? [])];
        target = blocks.find(block => Number(block.getAttribute('data-source-end')) > offset) ?? blocks[blocks.length - 1];
      } else {
        const line = markdown.slice(0, offset).split('\n').length - 1;
        target = shell.current?.querySelector(`[data-source-line="${line}"]`) ?? editor.current ?? undefined;
      }
      target?.scrollIntoView({ block: 'center', behavior: 'auto' });
    });
  }), [platform, diffSide, mobileView, markdown, viewMode]);
  // Markdown state, export and persistence are current in the input task.
  // Only the secondary textarea's DOM value waits for a short pause. Replacing
  // its entire value on every rich keystroke makes WebView reshape all source.
  const sourceMarkdown = editingView === 'preview' && (mobileView === 'preview' || !matchMedia('(max-width: 56.1875rem)').matches)
    ? inactiveSource : markdown;
  const linkedSelection = useLinkedSelection(editor, richEditor, richSource, markdown, sourceMarkdown, instanceId);
  useEffect(() => {
    if (editingView !== 'preview') return;
    const timer = setTimeout(() => setInactiveSource(markdown), 120);
    return () => clearTimeout(timer);
  }, [markdown, editingView]);
  const activateEditingView = useCallback((view: 'edit' | 'preview') => {
    if (editingViewRef.current !== view) {
      editingViewRef.current = view;
      const current = session.getSnapshot().markdown;
      setInactiveSource(current);
      setPreviewMarkdown(current);
      setEditingView(view);
    }
    activateView(view);
  }, [activateView, session]);
  const selectEditingView = useCallback((view: 'edit' | 'preview') => {
    // Display debounces apply only while an editor remains active. A newly
    // selected pane must receive the authoritative source before its next
    // native input task, including switches that do not focus its editor.
    const current = session.getSnapshot().markdown;
    setInactiveSource(current);
    setPreviewMarkdown(current);
    activateEditingView(view);
    selectView(view);
  }, [activateEditingView, selectView, session]);
  useLayoutEffect(() => {
    if (mode === 'source' || mode === 'rendered') { selectEditingView(mode === 'source' ? 'edit' : 'preview'); setSearch(null); }
  }, [mode, selectEditingView]);
  const onSourceFocus = useCallback(() => activateEditingView('edit'), [activateEditingView]);
  const onPreviewFocus = useCallback(() => activateEditingView('preview'), [activateEditingView]);
  useEffect(() => platform.subscribeEditorAction?.(action => {
    if (session.getSnapshot().composing) return;
    const focused = document.activeElement;
    if (focused?.closest('[role="dialog"]')) return;
    setSearch(previous => ({ action, sequence: (previous?.sequence ?? 0) + 1, rich: previous?.rich ?? editingViewRef.current === 'preview' }));
  }), [platform, session]);
  const updateFromPreview = useCallback((value: string) => {
    activateEditingView('preview');
    if (!setMarkdown(value, 'rich')) return;
    setPreviewMarkdown(value);
  }, [activateEditingView, setMarkdown]);
  const onRichRejected = useCallback((code: 'FILE_TOO_LARGE') => {
    setNotice({ text: t(errorMessages[code]), error: true });
  }, [t]);
  const focusEditor = useCallback(() => {
    if (viewMode === 'rendered') {
      requestAnimationFrame(() => preview.current?.querySelector<HTMLElement>('[contenteditable="true"]')?.focus());
      return;
    }
    selectEditingView('edit');
    requestAnimationFrame(() => editor.current?.focus());
  }, [selectEditingView, viewMode]);
  const resizeEditor = useCallback(() => {
    const element = editor.current;
    if (!element?.clientWidth) return;
    const scroll = window.scrollY;
    const style = getComputedStyle(element);
    const border = parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
    element.style.height = 'auto';
    const rootSize = parseFloat(getComputedStyle(document.documentElement).fontSize);
    element.style.height = `${(element.scrollHeight + border) / rootSize}rem`;
    element.scrollTop = 0;
    if (window.scrollY !== scroll) window.scrollTo(0, scroll);
  }, []);
  useLayoutEffect(() => {
    // The hidden Markdown pane does not need layout while typing in preview.
    // On desktop, resize the secondary pane after an input burst rather than
    // forcing textarea layout before each rich-editor paint.
    if (viewMode === 'rendered' || (viewMode === 'combined' && mobileView === 'preview' && matchMedia('(max-width: 56.1875rem)').matches)) return;
    const active = document.activeElement;
    if (active?.matches('input, textarea, [contenteditable="true"]') && !active.matches('.markdown-editor')) {
      const timer = setTimeout(resizeEditor, 160);
      return () => clearTimeout(timer);
    }
    resizeEditor();
  }, [markdown, mobileView, resizeEditor, viewMode]);
  useEffect(() => {
    const element = editor.current;
    if (!element) return;
    let width = element.getBoundingClientRect().width;
    let resizeFrame = 0;
    const observer = new ResizeObserver(() => {
      const next = element.getBoundingClientRect().width;
      if (next !== width) {
        width = next;
        cancelAnimationFrame(resizeFrame);
        resizeFrame = requestAnimationFrame(resizeEditor);
      }
    });
    observer.observe(element);
    let active = true;
    document.fonts.ready.then(() => { if (active) resizeEditor(); });
    document.fonts.addEventListener('loadingdone', resizeEditor);
    return () => { active = false; cancelAnimationFrame(resizeFrame); observer.disconnect(); document.fonts.removeEventListener('loadingdone', resizeEditor); };
  }, [resizeEditor]);

  useEffect(() => {
    const timer = setTimeout(() => setPreviewMarkdown(markdown), 200);
    return () => clearTimeout(timer);
  }, [markdown]);
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    let dispose: (() => void) | undefined;
    let active = true;
    import('./dev-capture').then(({ installCapture }) => { if (active) dispose = installCapture(setMarkdown); });
    return () => { active = false; dispose?.(); };
  }, []);

  useEffect(() => {
    if (platform.kind === 'vscode') return;
    setSaved(false);
    const timer = setTimeout(() => {
      void (async () => {
        try { await platform.persistDraft?.({ docId, sourceName: currentFile.current?.sourceName, sourceId: currentFile.current?.sourceId, diskText: diskTextRef.current ?? undefined, markdown, settings }); if (activeDocId.current === docId && session.getSnapshot().markdown === markdown && session.getSnapshot().settings === settings) { setSaved(true); setStorageError(false); } }
        catch { setStorageError(true); }
      })();
    }, 500);
    return () => clearTimeout(timer);
  }, [markdown, settings, platform, docId, session, diskText, sourceFile]);
  useEffect(() => {
    if (!platform.persistDraft || platform.kind === 'vscode') return;
    const flush = () => {
      const { markdown, settings } = session.snapshot();
      try { void Promise.resolve(platform.persistDraft?.({ docId: activeDocId.current, sourceName: currentFile.current?.sourceName, sourceId: currentFile.current?.sourceId, diskText: diskTextRef.current ?? undefined, markdown, settings })).catch(() => setStorageError(true)); }
      catch { /* The regular autosave state reports storage errors while visible. */ }
    };
    const onVisibility = () => { if (document.hidden) flush(); };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [platform, session]);
  useEffect(() => { platform.settingsChanged?.(settings); }, [settings, platform]);
  useEffect(() => platform.subscribeDocument?.(snapshot => {
    session.replace(snapshot.markdown);
    setInactiveSource(snapshot.markdown);
    setPreviewMarkdown(snapshot.markdown);
    setSaved(!snapshot.dirty);
  }), [platform, session]);

  useEffect(() => {
    if (!notice) return;
    if (notice.error) toast.error(notice.text); else toast.success(notice.text);
    setNotice(null);
  }, [notice]);

  useEffect(() => {
    let active = true;
    documentFonts(settings.fontFamily).then(fonts => {
      if (active) return Promise.all(fonts.map(activateFont));
    }).catch(error => { if (active) setNotice({ text: t(fontError(error)), error: true }); });
    return () => { active = false; };
  }, [settings.fontFamily, t]);

  const update = useCallback(<K extends keyof ExportSettings,>(key: K, value: ExportSettings[K]) => {
    session.update(key, value);
  }, [session]);

  const wrap = useCallback((before: string, after = '') => {
    const el = editor.current;
    if (!el) return;
    const markdown = session.getSnapshot().markdown;
    const start = el.selectionStart; const end = el.selectionEnd;
    const displayed = el.value;
    const selected = displayed.slice(start, end);
    const replacement = displayed.slice(0, start) + before + selected + after + displayed.slice(end);
    if (!setMarkdown(applyTextareaEdit(markdown, replacement), 'toolbar')) return;
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(start + before.length, end + before.length); });
  }, [session, setMarkdown]);

  const convert = useCallback(async (format: 'docx' | 'pdf' | 'md' | 'html') => {
    const { markdown, settings } = session.snapshot();
    if ((!markdown.trim() && format !== 'md') || exporting.current) return;
    exporting.current = true;
    setBusy(true);
    try {
      const filename = safeFilename(settings.title).replace(/\.docx$/i, `.${format}`);
      let saved: boolean;
      if (format === 'md') saved = await saveMarkdown(markdown, filename);
      else if (format === 'html') {
        const { exportPreparedHtml } = await import('./adapters/html');
        saved = await saveHtml(await exportPreparedHtml(markdownContext(markdown), settings, locale, platform.resolveImage ?? localImages.resolveImage, platform.readImage), filename);
      } else {
        const context = markdownContext(markdown);
        const fonts = await documentFonts(settings.fontFamily, context.root);
        if (format === 'pdf') {
          const { exportPreparedPdf } = await import('./adapters/pdf');
          saved = await savePdf(await exportPreparedPdf(context, settings, fonts, { resolveImage: platform.resolveImage ?? localImages.resolveImage, readImage: platform.readImage }), filename);
        } else saved = await saveDocx(await exportPreparedWord(context, settings, fonts, undefined, platform.resolveImage ?? localImages.resolveImage, platform.readImage), filename);
      }
      if (saved) {
        const label = format === 'docx' ? 'Word' : format === 'md' ? 'Markdown' : format === 'html' ? 'HTML' : 'PDF';
        setNotice({ text: locale === 'en' ? `${label} file saved.` : `فایل ${label} آماده شد و ذخیره شد.` });
      }
    } catch (error) {
      console.error(`${format.toUpperCase()} export failed`, error);
      setNotice({ text: t(errorMessage(error, "ذخیرهٔ فایل انجام نشد. فضای خالی و محل ذخیره را بررسی کن و دوباره امتحان کن.")), error: true });
    } finally { exporting.current = false; setBusy(false); }
  }, [t, locale, session, platform, localImages.resolveImage]);

  const [archived, setArchived] = useState(() => platform.kind === 'vscode' ? [] : readArchivedDrafts());
  const archive = useRef(archived);
  const storeArchive = useCallback((next: ArchivedDraft[]) => {
    archive.current = next;
    setArchived(next);
    try { writeArchivedDrafts(next); }
    catch {
      setNotice({ error: true, text: locale === 'fa' ? 'پیش‌نویس فقط تا بستن برنامه در دسترس است.' : 'The draft is available until you close the app.' });
    }
  }, [locale]);

  const rememberCurrent = useCallback(() => {
    const { markdown, settings } = session.snapshot();
    setPrevious({ markdown, title: settings.title, file: currentFile.current, disk: diskText, docId: activeDocId.current, settings });
    try { void Promise.resolve(platform.persistDraft?.({ docId: activeDocId.current, sourceName: currentFile.current?.sourceName, sourceId: currentFile.current?.sourceId, diskText: diskTextRef.current ?? undefined, markdown, settings })).catch(() => setStorageError(true)); } catch { setStorageError(true); }
    if (platform.kind !== 'vscode' && markdown !== defaultDocument && (markdown || currentFile.current || settings.title !== initial.settings.title)) {
      const next = archive.current.filter(draft => draft.title !== settings.title || draft.markdown !== markdown);
      const timestamp = Date.now();
      storeArchive([{ id: String(timestamp) + '-' + Math.random().toString(36).slice(2), markdown, title: settings.title, timestamp }, ...next].slice(0, 6));
    }
  }, [diskText, session, platform.kind, storeArchive, initial.settings.title]);

  const openDocument = useCallback((file: OpenedMarkdown, enterReader: boolean, replaceCurrent = false) => {
    if (session.getSnapshot().composing) return;
    if (!replaceCurrent && file.docId === activeDocId.current) {
      // A picker may return an older persisted draft while the current keystroke
      // is still inside the autosave debounce. Never replace that live text.
      const sameBaseline = diskTextRef.current === (file.diskText ?? file.text);
      currentFile.current = { ...file, connected: sameBaseline, saveOriginal: sameBaseline ? file.saveOriginal : undefined };
      setSourceFile(currentFile.current);
      if (!sameBaseline) setDiskState('conflict');
      return;
    }
    rememberCurrent();
    documentIdentity.current = Symbol();
    activeDocId.current = file.docId ?? newDocumentId();
    setDocId(activeDocId.current);
    void platform.documentOpened?.(activeDocId.current).catch(() => setStorageError(true));
    session.replace(file.text);
    if (file.settings) for (const key of Object.keys(file.settings) as (keyof ExportSettings)[]) session.update(key, file.settings[key]);
    setInactiveSource(file.text);
    setPreviewMarkdown(file.text);
    update('title', file.name);
    currentFile.current = file.sourceName ? file : null;
    setSourceFile(currentFile.current);
    setDiskText(file.diskText ?? (file.saveOriginal ? file.text : null));
    setDiskState('idle');
    setSearch(null);
    setReading(enterReader);
    selectEditingView(enterReader ? 'preview' : 'edit');
  }, [rememberCurrent, selectEditingView, session, update]);

  const [incoming, setIncoming] = useState<OpenedMarkdown[]>([]);
  useEffect(() => platform.subscribeIncomingFile?.(
    file => setIncoming(list => [...list, file]),
    () => setNotice({ text: locale === 'fa' ? 'فایل دریافتی باز نشد.' : 'Could not open the shared file.', error: true }),
  ), [locale, platform]);
  useEffect(() => {
    const file = incoming[0];
    if (!file || composing) return;
    setIncoming(list => list.slice(1));
    openDocument(file, !file.startEditing);
  }, [composing, incoming, openDocument]);

  const importFile = useCallback(async (editable = false) => {
    if (platform.kind === 'web' && !editable) { input.current?.click(); return; }
    try {
      const file = editable ? await platform.openEditableFile?.() : await openMarkdown();
      if (file) openDocument(file, !!file.sourceName);
    } catch (error) {
      setNotice({ text: t(errorMessage(error, "باز کردن فایل انجام نشد. یک فایل متنی یا Markdown انتخاب کن.")), error: true });
    }
  }, [openDocument, platform, t]);

  const saveOriginal = useCallback(async () => {
    const file = currentFile.current;
    if (!file?.saveOriginal || diskSaving.current || session.getSnapshot().composing) return;
    diskSaving.current = true;
    setDiskState('saving');
    const { markdown } = session.snapshot();
    try {
      const status = await file.saveOriginal(markdown);
      if (currentFile.current !== file) return;
      setDiskState(status === 'conflict' ? 'conflict' : 'idle');
      if (status === 'saved') setDiskText(markdown);
    } catch {
      if (currentFile.current === file) setDiskState('error');
    } finally {
      diskSaving.current = false;
    }
  }, [session]);

  const inspectSource = async (reconnect = false) => {
    const source = currentFile.current;
    if (!source || sourceBusy || diskSaving.current || session.getSnapshot().composing) return;
    const identity = documentIdentity.current;
    setSourceBusy(true);
    try {
      const file = reconnect && source.sourceId ? await platform.reconnectSource?.(source.sourceId) : await source.readOriginal?.();
      if (!file || identity !== documentIdentity.current || source !== currentFile.current) return;
      const settings = session.getSnapshot().settings;
      const next = { ...file, settings, name: settings.title, docId: activeDocId.current, sourceId: source.sourceId ?? file.sourceId };
      if (reconnect && diskTextRef.current === file.text) {
        currentFile.current = next; setSourceFile(next); setDiskState('idle');
      } else {
        const changed = diskTextRef.current !== file.text;
        currentFile.current = { ...next, connected: !changed, saveOriginal: changed ? undefined : next.saveOriginal }; setSourceFile(currentFile.current); setDiskState(changed ? 'conflict' : 'idle');
        setFileConflict({ file: next, local: session.getSnapshot().markdown, base: diskTextRef.current, identity });
      }
    } catch { setNotice({ error: true, text: locale === 'fa' ? 'دسترسی به فایل برقرار نشد؛ پیش‌نویس محفوظ است. فایل را از انتخابگر دوباره انتخاب کنید.' : 'Could not reconnect to the file. Your draft is preserved. Choose the file again using the picker.' }); }
    finally { setSourceBusy(false); }
  };
  const keepLocalVersion = async (conflict: FileConflict): Promise<boolean> => {
    if (diskSaving.current || !conflict.file.saveOriginal || documentIdentity.current !== conflict.identity || session.getSnapshot().markdown !== conflict.local || session.getSnapshot().composing) return false;
    diskSaving.current = true;
    try {
      const result = await conflict.file.saveOriginal(conflict.local);
      if (result !== 'saved') return false;
      if (documentIdentity.current === conflict.identity) {
        currentFile.current = conflict.file; setSourceFile(conflict.file); setDiskText(conflict.local); setDiskState('idle'); setFileConflict(null);
      }
      return true;
    } catch { return false; }
    finally { diskSaving.current = false; }
  };

  const onDirectionChange = useCallback((direction: ExportSettings['direction']) => update('direction', direction), [update]);
  const onTitleChange = useCallback((title: string) => update('title', title), [update]);
  const onSettings = useCallback(() => setSheet('settings'), []);
  const onNew = useCallback(() => {
    if (platform.kind === 'vscode') { platform.command?.('new'); return; }
    if (session.getSnapshot().composing) return;
    rememberCurrent();
    documentIdentity.current = Symbol();
    activeDocId.current = newDocumentId();
    setDocId(activeDocId.current);
    currentFile.current = null;
    setSourceFile(null);
    setDiskText(null);
    setDiskState('idle');
    setReading(false);
    setMarkdown('');
    setInactiveSource('');
    setPreviewMarkdown('');
    update('title', t("یادداشت تازه"));
    selectEditingView('edit');
    requestAnimationFrame(() => editor.current?.focus());
  }, [update, t, session, setMarkdown, rememberCurrent, selectEditingView]);
  const onRestore = useCallback(() => {
    if (previous === null || session.getSnapshot().composing) return;
    rememberCurrent();
    documentIdentity.current = Symbol();
    activeDocId.current = previous.docId;
    setDocId(previous.docId);
    session.replace(previous.markdown);
    for (const key of Object.keys(previous.settings) as (keyof ExportSettings)[]) session.update(key, previous.settings[key]);
    setInactiveSource(previous.markdown);
    setPreviewMarkdown(previous.markdown);
    currentFile.current = previous.file;
    setSourceFile(previous.file);
    setDiskText(previous.disk);
    setDiskState('idle');
    setPrevious(null);
  }, [previous, session, update, rememberCurrent]);
  const onOpen = useCallback(() => { void importFile(); }, [importFile]);
  const onExport = useCallback(() => { void convert('docx'); }, [convert]);
  const onExportPdf = useCallback(() => { void convert('pdf'); }, [convert]);
  const onExportMarkdown = useCallback(() => { void convert('md'); }, [convert]);
  const onExportHtml = useCallback(() => { void convert('html'); }, [convert]);
  const onWrap = wrap;

  const captureAi = (whole: boolean): AiEditSnapshot | null => {
    const base = session.getSnapshot().markdown;
    const identity = documentIdentity.current;
    if (whole) return { identity, base, from: 0, to: base.length };
    const field = editor.current;
    if (!field || field.selectionStart === field.selectionEnd) return null;
    return { identity, base, from: textareaToSourceOffset(base, field.selectionStart), to: textareaToSourceOffset(base, field.selectionEnd) };
  };
  const applyAi = (snapshot: AiEditSnapshot, replacement: string): boolean => {
    const state = session.getSnapshot();
    if (platform.readOnly || state.composing || reading || !richEditor || !richSource.current) return false;
    const next = proposedMarkdown(snapshot, state.markdown, documentIdentity.current, replacement);
    if (next === null) return false;
    if (!replaceMarkdown(richEditor, richSource.current, state.markdown, next)) return false;
    setRetainHistory(true);
    return true;
  };

  const documentHeading = <DocumentHeading instanceId={instanceId} hostControlled={platform.kind === 'vscode'} compact={embedded} direction={settings.direction} onDirectionChange={onDirectionChange} title={settings.title} busy={busy} canExport={!!markdown.trim()} onTitleChange={onTitleChange} onOpen={onOpen} onNew={onNew} onSettings={onSettings} onExport={onExport} onExportPdf={onExportPdf} onExportMarkdown={onExportMarkdown} onExportHtml={platform.kind === 'vscode' ? undefined : onExportHtml} />;
  const wordCount = markdown.trim() ? markdown.trim().split(/\s+/u).length : 0;
  const sampleLibrary = SampleLibraryLauncher && <Suspense fallback={null}><SampleLibraryLauncher
    current={() => session.getSnapshot().markdown} readOnly={readOnly}
    load={next => {
      if (!richEditor || !richSource.current || session.getSnapshot().composing) return false;
      if (!replaceMarkdown(richEditor, richSource.current, session.getSnapshot().markdown, next)) return false;
      if (platform.kind !== 'vscode') setRetainHistory(true);
      setInactiveSource(next);
      setPreviewMarkdown(next);
      selectEditingView(viewMode === 'source' ? 'edit' : 'preview');
      requestAnimationFrame(() => {
        if (viewMode === 'source') { editor.current?.focus(); editor.current?.setSelectionRange(0, 0); }
        else richEditor.commands.focus('start');
      });
      return true;
    }} /></Suspense>;

  return (
    <div ref={shell} className="app-shell" data-document-title={settings.title} data-embedded={embedded || undefined} data-reading={reading || undefined} data-host={platform.kind} data-comparison={comparison?.side} onKeyDownCapture={event => {
      if (event.nativeEvent.isComposing) return;
      if (!(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      const command = key === 's' ? 'save' : key === 'z' ? (event.shiftKey ? 'redo' : 'undo') : key === 'y' ? 'redo' : null;
      const documentInput = (event.target as HTMLElement).closest('.markdown-editor, .rich-document');
      if (platform.kind !== 'vscode') {
        if (command === 'save' && currentFile.current?.saveOriginal) {
          event.preventDefault(); event.stopPropagation(); void saveOriginal(); return;
        }
        if (retainHistory && documentInput && !readOnly && (command === 'undo' || command === 'redo') && richEditor && richSource.current) {
          event.preventDefault(); event.stopPropagation();
          const current = session.getSnapshot().markdown;
          replaceMarkdown(richEditor, richSource.current, richSource.current.snapshot(richEditor.state.doc).text, current, true);
          richEditor.commands[command]();
        }
        return;
      }
      if ((command === 'undo' || command === 'redo') && !documentInput && (event.target as HTMLElement).matches('input, textarea, [contenteditable="true"]')) {
        // Let ordinary form controls keep their browser history without the
        // outer VS Code webview forwarding Undo to the Markdown document.
        event.stopPropagation();
        return;
      }
      if (command && (command === 'save' || documentInput)) { event.preventDefault(); event.stopPropagation(); if (!readOnly) platform.command?.(command); }
    }}>
      {!embedded && <BrandHeader theme={displayTheme} />}

      <main>
        {fileConflict && <FileConflictDialog conflict={fileConflict} onClose={() => setFileConflict(null)} onKeepLocal={keepLocalVersion}
          onRefresh={() => { void inspectSource(); }} onUseFile={async () => {
            const valid = () => documentIdentity.current === fileConflict.identity && session.getSnapshot().markdown === fileConflict.local && !session.getSnapshot().composing;
            if (!valid()) return false;
            const settings = { ...session.getSnapshot().settings, title: session.getSnapshot().settings.title + (locale === 'fa' ? ' (پیش‌نویس پیش از بازخوانی)' : ' (Draft before reload)') };
            try {
              if (platform.preserveDraft) await platform.preserveDraft({ markdown: fileConflict.local, settings });
              else {
                const next = [{ id: newDocumentId(), markdown: fileConflict.local, title: settings.title, timestamp: Date.now() }, ...archive.current].slice(0, 6);
                writeArchivedDrafts(next); archive.current = next; setArchived(next);
              }
            } catch { return false; }
            if (!valid()) return false;
            openDocument(fileConflict.file, true, true); setFileConflict(null); return true;
          }} />}
        {!embedded && platform.kind === 'vscode' && <nav className="host-actions" aria-label="VS Code">
          <Button variant="outline" onClick={() => { selectEditingView('preview'); platform.command?.('source'); }}>{locale === 'fa' ? 'منبع بومی VS Code' : 'VS Code source'}</Button>
          <Button variant="outline" onClick={() => platform.command?.('preview')}>{locale === 'fa' ? 'پیش‌نمایش VS Code' : 'VS Code preview'}</Button>
          <Button variant="outline" onClick={() => platform.command?.('diff')}>Git diff</Button>
          <Button variant="outline" onClick={() => platform.command?.('stagedDiff')}>Staged diff</Button>
          <Button variant="outline" disabled={readOnly} onClick={() => platform.command?.('save')}>{locale === 'fa' ? 'ذخیرهٔ سند' : 'Save document'}</Button>
          <Button variant="ghost" disabled={readOnly} onClick={() => platform.command?.('undo')}>Undo</Button>
          <Button variant="ghost" disabled={readOnly} onClick={() => platform.command?.('redo')}>Redo</Button>
        </nav>}
        {!embedded && comparison && diff && <DiffToolbar comparison={comparison} diff={diff} index={changeIndex} onNavigate={index => platform.navigateComparison?.(index)} />}
        {search && <EditorSearch request={{ ...search, rich: format === 'markdown' && search.rich }} markdown={markdown} source={editor} rich={format === 'markdown' ? richEditor : null} readOnly={readOnly} reading={reading && format === 'markdown'} instanceId={instanceId} onChange={setMarkdown} onClose={() => { setSearch(null); if (reading) findInReading.current?.focus({ preventScroll: true }); }} />}
        <IntroControls direction={settings.direction} onDirectionChange={onDirectionChange} />

        <div className="workspace">
          <section className="document-panel" aria-label={t("ویرایش سند")}>
            {controlsTarget ? createPortal(documentHeading, controlsTarget) : documentHeading}
            {!embedded && platform.kind !== 'vscode' && <div className="workspace-commands">
              <details className="document-utilities">
                <summary><SlidersHorizontal aria-hidden="true" />{locale === 'fa' ? 'ابزارهای سند' : 'Document tools'}<ChevronDown aria-hidden="true" /></summary>
                <div className="utility-grid">
                  <section><h2>{locale === 'fa' ? 'متن و نمایش' : 'Text and display'}</h2>
              {!platform.readOnly && !reading && !oversized && <TextTools capture={() => ({ text: session.getSnapshot().markdown, identity: documentIdentity.current })} apply={(base, next) => {
                if (documentIdentity.current !== base.identity || session.getSnapshot().markdown !== base.text || session.getSnapshot().composing || !richEditor || !richSource.current) return false;
                if (!replaceMarkdown(richEditor, richSource.current, base.text, next)) return false;
                setRetainHistory(true); return true;
              }} />}
              <Select value={format} onValueChange={value => { setFormat(value as TextFormat); try { localStorage.setItem(`parsiword-format:${docId}`, value); } catch { /* Apply for this session. */ } }}><SelectTrigger className="w-auto min-w-32" aria-label={locale === 'fa' ? 'نمایش به‌صورت' : 'View as'}><SelectValue /></SelectTrigger><SelectContent>{textFormats.map(item => <SelectItem key={item} value={item}>{item === 'todo' ? 'todo.txt' : item}</SelectItem>)}</SelectContent></Select>
                  </section>
                  <section><h2>{locale === 'fa' ? 'فایل‌ها و پشتیبان' : 'Files and backups'}</h2>
              <WorkspaceTransfer host={platform} current={() => ({ ...session.snapshot(), docId: activeDocId.current })} />
              {platform.listFileRecoveries && platform.openFileRecovery && <FileRecoveries list={platform.listFileRecoveries} openFile={platform.openFileRecovery} onOpen={file => openDocument(file, false)} />}
              {platform.localDocuments && <LocalDocuments favorite={platform.setDocumentFavorite} currentDocId={docId} list={platform.localDocuments} onOpen={file => openDocument(file, false)} />}
              {archived.length > 0 && <DraftShelf drafts={archived} onOpen={draft => openDocument({ name: draft.title, text: draft.markdown }, false)}
                onRemove={draft => storeArchive(archive.current.filter(item => item.id !== draft.id))} />}
              {platform.openNotebook && <NotebookDialog pick={platform.openNotebook} onOpen={file => openDocument(file, true)} />}
              {platform.openEditableFile && <Button variant="outline" size="sm" onClick={() => { void importFile(true); }}>{locale === 'fa' ? 'بازکردن برای ذخیرهٔ درجا' : 'Open for in-place editing'}</Button>}
                  </section>
                  <section><h2>{locale === 'fa' ? 'دستیارهای نوشتن' : 'Writing assistants'}</h2>
              {!oversized && !platform.readOnly && <LlmApiDialog capture={captureAi} apply={applyAi} transport={platform.requestLlm} />}
              {!oversized && <ConnectorDialog capture={captureAi} apply={applyAi} />}
                  </section>
                </div>
              </details>
              {!oversized && <Button variant={reading ? 'default' : 'outline'} size="sm" onClick={() => {
                if (session.getSnapshot().composing) return;
                setSearch(null);
                selectEditingView('preview');
                setReading(!reading);
              }}><BookOpen aria-hidden="true" />{reading ? (locale === 'fa' ? 'ویرایش' : 'Edit') : (locale === 'fa' ? 'مطالعه' : 'Read')}</Button>}
              {platform.screenPrivacy && <ScreenPrivacy service={platform.screenPrivacy} />}
              {!platform.readOnly && !oversized && <InkPad key={docId} docId={docId} context={() => session.snapshot()} store={platform.ink} nativeCapture={platform.captureNativeInk} clearNative={platform.clearNativeInk} handwriting={platform.handwriting} onInsertText={(text, placement, nearby) => {
                const current = session.getSnapshot();
                if (current.composing || current.markdown !== placement.base || placement.identity !== documentIdentity.current) return false;
                const at = nearby ? placement.at : current.markdown.length;
                const newline = current.markdown.match(/\r\n|\r|\n/)?.[0] ?? '\n';
                const next = current.markdown.slice(0, at) + (at ? newline + newline : '') + text.replace(/\r\n|\r|\n/g, newline) + (at < current.markdown.length ? newline + newline : '') + current.markdown.slice(at);
                if (richEditor && richSource.current && replaceMarkdown(richEditor, richSource.current, current.markdown, next, false, reading)) { setRetainHistory(true); return true; }
                return setMarkdown(next, 'toolbar');
              }} locate={offset => {
                const panel = preview.current;
                const blocks = [...panel?.querySelectorAll<HTMLElement>('[data-source-start]') ?? []];
                const target = blocks.find((block, index) => Number(block.dataset.sourceStart) <= offset && (!blocks[index + 1] || Number(blocks[index + 1].dataset.sourceStart) > offset));
                target?.scrollIntoView({ block: 'center' });
              }} capturePlacement={() => {
                const base = session.getSnapshot().markdown;
                let offset: number | undefined;
                if (reading) {
                  const panel = preview.current;
                  if (panel) {
                    const top = Math.max(0, panel.getBoundingClientRect().top);
                    const blocks = [...panel.querySelectorAll<HTMLElement>('[data-source-start]')];
                    const block = blocks.find(item => item.getBoundingClientRect().bottom > top + 12);
                    offset = Number(block?.dataset.sourceStart);
                  }
                } else if (editingViewRef.current === 'edit' && editor.current) {
                  offset = textareaToSourceOffset(base, editor.current.selectionStart);
                } else if (richEditor && richSource.current?.snapshot(richEditor.state.doc).text === base) {
                  const { from, to } = richEditor.state.selection;
                  offset = richSource.current.sourceRange(richEditor.state.doc, from, to)?.start;
                }
                const blocks = markdownContext(base).root.children;
                const block = offset === undefined || !Number.isFinite(offset) ? blocks[blocks.length - 1] : blocks.find(node => {
                  const position = node.position;
                  return position && position.start.offset! <= offset! && position.end.offset! >= offset!;
                });
                return { at: block?.position?.end.offset ?? base.length, blockStart: block?.position?.start.offset ?? 0, base, identity: documentIdentity.current };
              }} onInsert={(url, label, placement, nearby, previousUrl) => {
                const description = label.replace(/[\\[\]]/g, '\\$&');
                const current = session.getSnapshot();
                if (current.composing || placement.base !== current.markdown || placement.identity !== documentIdentity.current) return false;
                const at = nearby ? placement.at : current.markdown.length;
                const before = current.markdown.slice(0, at);
                const after = current.markdown.slice(at);
                const newline = current.markdown.match(/\r\n|\r|\n/)?.[0] ?? '\n';
                let next: string;
                if (previousUrl) {
                  const position = current.markdown.indexOf(previousUrl);
                  if (position < 0 || current.markdown.indexOf(previousUrl, position + 1) >= 0) return false;
                  next = current.markdown.slice(0, position) + url + current.markdown.slice(position + previousUrl.length);
                } else next = before + (before ? newline + newline : '') + `![${description}](${url})` + (after ? newline + newline + after : newline);
                if (richEditor && richSource.current && replaceMarkdown(richEditor, richSource.current, current.markdown, next, false, reading)) {
                  setRetainHistory(true);
                  return true;
                }
                return setMarkdown(next, 'toolbar');
              }} />}
              {reading && format === 'markdown' && !oversized && <ReaderOutline key={sourceFile?.sourceName ?? settings.title} markdown={markdown} preview={preview} fileName={sourceFile?.sourceName} docId={docId} />}
              {reading && !oversized && !platform.readOnly && /\[[ xX]\]/.test(markdown) && <ReaderTasks markdown={markdown} onToggle={(expected, offset, marker, checked) => {
                const state = session.getSnapshot();
                if (state.composing || state.markdown !== expected || expected[offset] !== marker || !richSource.current || !richEditor) return;
                const next = expected.slice(0, offset) + (checked ? 'x' : ' ') + expected.slice(offset + 1);
                if (replaceMarkdown(richEditor, richSource.current, expected, next, false, true)) setRetainHistory(true);
              }} />}
              {reading && !oversized && <ReaderAppearanceControl appearance={readingAppearance} onChange={setReadingAppearance} />}
              {reading && !oversized && <Button ref={findInReading} variant="ghost" size="sm" onClick={() => setSearch({ action: 'find', rich: true, sequence: (search?.sequence ?? 0) + 1 })}>{locale === 'fa' ? 'جست‌وجو' : 'Find'}</Button>}
              {sourceFile && <div className="flex w-full min-w-0 flex-wrap items-center gap-2">
                <bdi className="max-w-full break-all text-sm">{sourceFile.sourceName}</bdi>
                {sourceFile.sourceId && !sourceFile.saveOriginal && platform.reconnectSource && <Button size="sm" variant="outline" disabled={sourceBusy} onClick={() => { void inspectSource(true); }}>{locale === 'fa' ? 'اتصال دوباره به اصل' : 'Reconnect original'}</Button>}
                {sourceFile.readOriginal && <Button size="sm" variant="outline" disabled={sourceBusy || diskState === 'saving'} onClick={() => { void inspectSource(); }}>{locale === 'fa' ? 'بررسی نسخهٔ فایل' : 'Review file version'}</Button>}
                {sourceFile.saveOriginal && <Button size="sm" disabled={diskState === 'saving' || diskState === 'conflict' || diskText === markdown} onClick={() => { void saveOriginal(); }}>{locale === 'fa' ? 'ذخیره روی فایل اصلی' : 'Save original'}</Button>}
                <Button variant="outline" size="sm" disabled={busy} onClick={onExportMarkdown}>{locale === 'fa' ? 'ذخیرهٔ کپی' : 'Save a copy'}</Button>
                <span className="text-sm text-muted-foreground" role="status">{diskState === 'conflict'
                  ? (locale === 'fa' ? 'فایل در جای دیگری تغییر کرده است.' : 'The original file changed elsewhere.')
                  : diskState === 'error' ? (locale === 'fa' ? 'ذخیرهٔ فایل انجام نشد. یک کپی ذخیره کنید.' : 'Could not save the original. Save a copy to keep your changes.')
                  : diskState === 'saving' ? (locale === 'fa' ? 'در حال نوشتن در فایل…' : 'Writing to file…')
                  : !sourceFile.saveOriginal ? sourceFile.connected ? (locale === 'fa' ? 'فایل فقط خواندنی' : 'Read-only file') : sourceFile.sourceId ? (locale === 'fa' ? 'پیش‌نویس محفوظ؛ اصل نیازمند اتصال دوباره است' : 'Draft preserved; reconnect to check original') : (locale === 'fa' ? 'پیش‌نویس محلی از فایل ورودی' : 'Local draft from imported file')
                  : diskText === markdown ? (locale === 'fa' ? 'در فایل ذخیره شده' : 'Saved to original')
                  : (locale === 'fa' ? 'تغییر ذخیره‌نشده در فایل اصلی' : 'Changes pending in original')}</span>
              </div>}
            </div>}
            {platform.kind === 'web' && <LocalImageBaseControl model={localImages} />}

            {oversized && <div role="alert" className="p-4 text-sm">{locale === 'en' ? 'The complete recovered document exceeds the editing limit. It is preserved here: save a Markdown copy or delete text to return below 500,000 characters. Rich preview is paused.' : 'متن بازیابی‌شده کامل حفظ شده و از حد ویرایش بیشتر است. یک نسخهٔ Markdown ذخیره کن یا با حذف متن آن را به زیر ۵۰۰ هزار نویسه برسان. پیش‌نمایش موقتاً متوقف است.'}</div>}
            <div className="live-workspace" data-view={reading && !oversized ? "preview" : mobileView} data-mode={viewMode} data-reading={reading && !oversized || undefined}>
            {!reading && <MobileViewSwitch view={mobileView} onSelect={selectEditingView} />}
            <WorkspacePanels
              instanceId={instanceId}
              combined={viewMode === 'combined'}
              direction={dir}
              label={locale === 'en' ? 'Resize editor and preview' : 'تغییر عرض ویرایشگر و پیش‌نمایش'}
              source={
                <section id={elementId("edit-panel")} className="editing-pane" aria-labelledby={elementId("edit-heading")} onPointerDownCapture={onSourceFocus}>
                  <div className="pane-heading"><h2 id={elementId("edit-heading")}><Code2 size="1.0625rem" /> {t("ویرایش متن")}</h2><span>Markdown</span></div>
                  <SourceToolbar readOnly={readOnly} canRestore={previous !== null} onWrap={onWrap} onRestore={onRestore} />
                  <FieldGroup className="gap-0"><Field className="gap-0"><FieldLabel htmlFor={elementId("markdown-source")} className="sr-only">{t("متن Markdown")}</FieldLabel><MarkdownSourceEditor id={elementId("markdown-source")} editorRef={editor} value={sourceMarkdown} direction={settings.direction} onFocus={onSourceFocus} onChange={value => setMarkdown(current => applyTextareaEdit(current, value))} onCompositionChange={onCompositionChange} diff={diffSide} readOnly={readOnly} searching={!!search} linkedSelection={linkedSelection} /></Field></FieldGroup>
                </section>
              }
              preview={
                <section id={elementId("preview-pane")} className="preview-pane" aria-labelledby={elementId("preview-heading")}>
                  <div className="pane-heading"><h2 id={elementId("preview-heading")}><BookOpen size="1.0625rem" /> {t("پیش‌نمایش")}</h2></div>
                  <div ref={preview} id={elementId("preview-panel")} className="preview-panel" data-reading-palette={reading ? readingAppearance.palette : undefined}
                    style={reading ? { lineHeight: readingAppearance.spacing } : undefined} aria-busy={previewMarkdown !== markdown} onFocusCapture={onPreviewFocus} onPointerDownCapture={onPreviewFocus}>
                    {!oversized && format !== 'markdown' && <SpecialDocument format={format} source={markdown} name={sourceFile?.sourceName ?? settings.title} host={platform} onChange={(base, next) => session.getSnapshot().markdown === base && !session.getSnapshot().composing && setMarkdown(next)} />}
                    <div hidden={format !== 'markdown'}>{!oversized && <EditablePreview retainExternalHistory={retainHistory} markdown={previewMarkdown} direction={settings.direction} fontFamily={settings.fontFamily} fontSize={reading ? settings.fontSize * readingAppearance.scale / 100 : settings.fontSize} onChange={updateFromPreview} onStartWriting={focusEditor} onCompositionChange={onCompositionChange} onRejected={onRichRejected} diff={diffSide} readOnly={readOnly || format !== 'markdown'} resolveImage={platform.resolveImage ?? localImages.resolveImage} openLink={platform.openLink} showReadOnlyToolbar={embedded} onEditor={onRichEditor} />}</div>
                  </div>
                </section>
              }
            />
            </div>

            <div className="editor-status"><span>{number(wordCount)} {t("واژه")}<span className="separator">·</span> {number(markdown.length)} {t("نویسه")}</span>{platform.kind === 'vscode' && sampleLibrary}<Badge variant={storageError ? 'destructive' : 'secondary'}>{storageError ? t("ذخیرهٔ خودکار در دسترس نیست") : saved ? <><CheckCheck data-icon="inline-start" /> {t("ذخیره شد")}</> : t("در حال ذخیره…")}</Badge></div>
          </section>

        </div>
        <div className="privacy-note workspace-privacy"><ShieldCheck size="1rem" /><span>{t("متن تو روی دستگاه پردازش می‌شود. فونت‌های جدید و تصاویر آنلاین از اینترنت دریافت می‌شوند.")}</span></div>
        <section className="product-explanation" aria-labelledby="why-parsiword">
          <h2 id="why-parsiword">{t('چرا پارسی‌ورد؟')}</h2>
          <p>{t('دیدن و ویرایش Markdown راست‌به‌چپ نباید سخت باشد. پارسی‌ورد منبع Markdown و پیش‌نمایش قابل ویرایش را کنار هم می‌گذارد تا متن فارسی و عربی، واژه‌های انگلیسی، عددها و فرمول‌ها را در جهت مناسب بخوانی و ویرایش کنی.')}</p>
          <p>{t('در منبع Markdown یا مستقیماً در پیش‌نمایش بنویس؛ تغییرات بین هر دو هماهنگ می‌شوند. سپس همان سند را با فونت جاسازی‌شده در قالب Word یا PDF ذخیره کن.')}</p>
        </section>
        <footer className="page-footer">
          <span>{t('ساخته‌شده برای نوشتن، به زبان خودت.')}</span>
          <nav className="footer-links flex flex-wrap items-center gap-x-4 gap-y-2" aria-label="GitHub">
            <a href="https://github.com/SoroushJM" dir="ltr">GitHub · SoroushJM</a>
            <a href="https://github.com/SoroushJM/ParsiWord">{t('سورس پروژه')}</a>
          </nav>
          <div className="flex items-center gap-2"><span>{t('نسخهٔ آزمایشی')} <bdi dir="ltr">{platform.version}</bdi></span><AiPromptButton />{platform.kind !== 'vscode' && sampleLibrary}</div>
        </footer>
      </main>

      <input className="sr-only" ref={input} type="file" accept=".md,.markdown,.mdown,.mkd,.mkdn,.mdwn,.mdtxt,.mdtext,.txt,.csv,.tsv,.org,.adoc,.json,.yaml,.yml,.toml,.ini,.log,.py,.js,.ts,.kt,.java,.rs,.go,.sh,.tex,text/*,application/json" onChange={async e => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        try {
          if (file.size > MAX_TEXT_FILE_BYTES) {
            setNotice({ text: t("حجم فایل برای این نسخه بیش از حد بزرگ است."), error: true });
            return;
          }
          const { text } = decodeTextFile(new Uint8Array(await file.arrayBuffer()));
          openDocument({ name: file.name.replace(/\.(md|markdown|mdown|mkd|txt)$/i, '').slice(0, 90), text, sourceName: file.name }, false);
        } catch {
          setNotice({ text: t("باز کردن فایل انجام نشد. یک فایل متنی یا Markdown انتخاب کن."), error: true });
        }
      }} />

      {(!embedded || instanceId === 'modified') && <Toaster dir={dir} position="bottom-center" theme={displayTheme.resolvedTheme} closeButton
        offset={{ bottom: 'calc(1.5rem + env(safe-area-inset-bottom, 0rem))', left: '1.5rem', right: '1.5rem' }}
        mobileOffset={{ bottom: 'calc(1.5rem + env(safe-area-inset-bottom, 0rem))', left: '1rem', right: '1rem' }} />}
      <ExportSettingsDialog settings={settings} sheet={sheet} onSheetChange={setSheet} onUpdate={update} />
    </div>
  );
}

export default App;
