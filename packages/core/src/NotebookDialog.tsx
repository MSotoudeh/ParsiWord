import { useMemo, useRef, useState } from 'react';
import { FolderOpen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { NotebookFile, NotebookFolder, OpenedMarkdown } from './host';
import { defaultNotebookScan, notebookOptions, searchNotebook, reviewedNotebookReplacements, type NotebookMutation, type NotebookMutationResult } from './notebook';
import { findPersianText } from './editor-search';
import { useLocale } from './locale';

export function NotebookDialog({ pick, onOpen }: { pick: () => Promise<NotebookFolder | null>; onOpen: (file: OpenedMarkdown) => void }) {
  const { locale, dir } = useLocale();
  const fa = locale === 'fa';
  const [open, setOpen] = useState(false);
  const [folder, setFolder] = useState<NotebookFolder>();
  const [files, setFiles] = useState<NotebookFile[]>([]);
  const [query, setQuery] = useState('');
  const [visible, setVisible] = useState(200);
  const [content, setContent] = useState('');
  const [hits, setHits] = useState<Awaited<ReturnType<typeof searchNotebook>> | null>(null);
  const [progress, setProgress] = useState('');
  const [limited, setLimited] = useState(false);
  const [options, setOptions] = useState(defaultNotebookScan);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [action, setAction] = useState<NotebookMutation['action']>('file');
  const [target, setTarget] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [results, setResults] = useState<NotebookMutationResult[]>([]);
  const [replacements, setReplacements] = useState<NotebookMutation[]>([]);
  const [info, setInfo] = useState<{ size: number; sha256: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const sorted = useMemo(() => { const collator = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' }); return files.slice().sort((a, b) => collator.compare(a.path, b.path)); }, [files, locale]);
  const found = sorted.filter(item => !query.trim() || findPersianText(item.path, query.trim()).length > 0);
  const label = fa ? 'دفتر فایل‌ها' : 'Notebook folder';
  const run = async (operation: (controller: AbortController, current: () => boolean) => Promise<void>) => {
    if (busy) return;
    const controller = new AbortController(); pending.current = controller;
    const id = ++generation.current;
    setError(false); setBusy(true);
    try { await operation(controller, () => id === generation.current && !controller.signal.aborted); }
    catch { if (id === generation.current && !controller.signal.aborted) setError(true); }
    finally { if (id === generation.current) { setBusy(false); setWriting(false); pending.current = null; } }
  };
  const refresh = async (controller: AbortController) => {
    if (!folder?.refresh) return;
    const listing = await folder.refresh(options, controller.signal);
    if (!controller.signal.aborted) { setFiles(listing.files); setLimited(listing.limited); setHits(null); }
  };
  const mutate = (replace = false) => { void run(async controller => {
    if (!folder?.mutate) return;
    setWriting(true);
    const command: NotebookMutation = { action, ids: [...selected], target, recursive: confirmed };
    const commands = replace ? replacements : [command];
    const result: NotebookMutationResult[] = [], retry: NotebookMutation[] = [];
    for (const item of commands) { const rows = await folder.mutate(item); result.push(...rows); retry.push(...reviewedNotebookReplacements(item, rows)); }
    setReplacements(retry);
    setResults(result); setSelected(new Set(result.filter(item => item.status === 'exists').map(item => item.id)));
    await refresh(controller);
  }); };
  return <Dialog open={open} onOpenChange={next => {
    if (!next && writing) return;
    if (!next) { generation.current++; pending.current?.abort(); pending.current = null; setBusy(false); }
    setOpen(next);
  }}>
    <DialogTrigger asChild><Button variant="ghost" size="sm"><FolderOpen aria-hidden="true" />{label}</Button></DialogTrigger>
    <DialogContent dir={dir} aria-describedby={undefined} className="max-h-[90dvh] overflow-auto sm:max-w-3xl">
      <DialogTitle>{label}</DialogTitle>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={busy} onClick={() => { void run(async (_controller, current) => {
          const next = await pick();
          if (next && current()) { setFolder(next); setFiles(next.files); setLimited(!!next.limited); setQuery(''); setSelected(new Set()); setResults([]); setReplacements([]); setHits(null); }
        }); }}>{folder ? (fa ? 'انتخاب دوبارهٔ پوشه' : 'Choose another folder') : (fa ? 'انتخاب پوشه' : 'Choose a folder')}</Button>
        {folder?.refresh && <Button disabled={busy} variant="outline" onClick={() => { void run(refresh); }}>{fa ? 'تازه‌سازی' : 'Refresh folder'}</Button>}
        {busy && !writing && <Button variant="outline" onClick={() => pending.current?.abort()}>{fa ? 'لغو' : 'Cancel scan'}</Button>}
      </div>
      {folder && <>
        <bdi className="min-w-0 break-all font-medium">{folder.name}</bdi>
        {folder.refresh && <details><summary className="min-h-12 cursor-pointer py-3">{fa ? 'تنظیمات پوشه' : 'Folder options'}</summary><div className="grid gap-3 sm:grid-cols-2">
          <label>{fa ? 'عمق پیمایش' : 'Scan depth'}<Input type="number" min={0} max={20} disabled={busy} value={options.depth} onChange={event => setOptions(notebookOptions({ ...options, depth: event.target.valueAsNumber }))} /></label>
          <label>{fa ? 'سقف تعداد ورودی' : 'Maximum entries'}<Input type="number" min={10} max={10000} disabled={busy} value={options.maximum} onChange={event => setOptions(notebookOptions({ ...options, maximum: event.target.valueAsNumber }))} /></label>
          <label className="flex min-h-12 items-center gap-2"><Checkbox checked={options.hidden} disabled={busy} onCheckedChange={value => setOptions({ ...options, hidden: value === true })} />{fa ? 'نمایش فایل‌های مخفی' : 'Show hidden files'}</label>
          <label>{fa ? 'مسیرهای مستثنا، جداشده با ویرگول' : 'Excluded paths, comma separated'}<Input disabled={busy} value={options.excluded.join(',')} onChange={event => setOptions({ ...options, excluded: event.target.value.split(',').map(part => part.trim()).filter(Boolean) })} /></label>
        </div></details>}
        {limited && <p role="status">{fa ? 'پیمایش به سقف تعداد یا عمق رسید؛ تنظیمات را تغییر دهید و تازه‌سازی کنید.' : 'The scan reached its entry or depth limit. Adjust the options and refresh.'}</p>}
        <Input value={query} onChange={event => { setQuery(event.target.value); setVisible(200); }} aria-label={fa ? 'جست‌وجوی نام فایل' : 'Find a file by name'} />
        {folder.read && <div className="flex flex-wrap gap-2"><Input className="min-w-0 flex-1" value={content} onChange={event => setContent(event.target.value)} aria-label={fa ? 'جست‌وجوی محتوای فایل‌ها' : 'Find file contents'} />
          <Button disabled={busy || !content.trim()} variant="outline" onClick={() => { void run(async (controller, current) => {
            setHits([]); setProgress('');
            const hits = await searchNotebook(files, content, folder.read!, controller.signal, (done, total) => { if (current()) setProgress(`${done.toLocaleString(locale)} / ${total.toLocaleString(locale)}`); }, hit => { if (current()) setHits(old => [...old ?? [], hit]); });
            if (current()) setHits(hits);
          }); }}>{fa ? 'جست‌وجوی محتوا' : 'Search contents'}</Button>
          {progress && <span role="status">{progress}</span>}
        </div>}
        {hits && <section><h3>{fa ? 'نتایج محتوا (حداکثر ۲۰۰ فایل)' : 'Content results (up to 200 files)'}</h3><ul>{hits.map(hit => <li key={hit.id}><Button className="h-auto min-h-12 w-full flex-col items-start whitespace-normal text-start" disabled={busy && writing} variant="ghost" onClick={() => { void run(async () => { const result = await folder.open(hit.id); if (result) { onOpen(result); setOpen(false); } }); }}><bdi>{hit.path}</bdi><small className="break-all">{hit.excerpt}</small></Button></li>)}</ul></section>}
        {folder.mutate && <details><summary className="min-h-12 cursor-pointer py-3">{fa ? 'مدیریت فایل‌ها' : 'Manage files'}</summary><div className="grid gap-3">
          <Select value={action} disabled={busy} onValueChange={value => { setAction(value as NotebookMutation['action']); setConfirmed(false); setResults([]); setReplacements([]); }}><SelectTrigger aria-label={fa ? 'عملیات فایل' : 'File operation'}><SelectValue /></SelectTrigger><SelectContent>
            {(['file', 'directory', 'rename', 'copy', 'move', 'delete'] as const).map((value, index) => <SelectItem key={value} value={value}>{(fa ? ['فایل جدید', 'پوشهٔ جدید', 'تغییر نام', 'کپی', 'انتقال', 'حذف'] : ['New file', 'New folder', 'Rename', 'Copy', 'Move', 'Delete'])[index]}</SelectItem>)}
          </SelectContent></Select>
          {action !== 'delete' && <label>{fa ? 'مسیر مقصد از ریشهٔ دفتر؛ برای چند فایل، پوشهٔ مقصد' : 'Target path from notebook root; a destination folder for multiple files'}<Input value={target} disabled={busy} placeholder="notes/new-note.md" onChange={event => { setTarget(event.target.value); setResults([]); setReplacements([]); }} /></label>}
          {action === 'delete' && <label className="flex items-center gap-2"><Checkbox disabled={busy} checked={confirmed} onCheckedChange={value => setConfirmed(value === true)} />{fa ? 'حذف موارد انتخابی و محتوای پوشه‌های انتخابی را می‌خواهم.' : 'Delete the selected entries, including contents of selected folders.'}</label>}
          <p>{fa ? `${selected.size.toLocaleString(locale)} مورد انتخاب شده` : `${selected.size} selected`}</p>
          <Button disabled={busy || (action === 'delete' ? !confirmed || !selected.size : !target.trim() || (!['file', 'directory'].includes(action) && !selected.size))} variant={action === 'delete' ? 'destructive' : 'outline'} onClick={() => mutate()}>{fa ? 'اجرای عملیات' : 'Run operation'}</Button>
          {results.map((result, index) => <p key={index} className="break-all" role="status"><bdi>{result.path}</bdi>: {result.status === 'ok' ? (fa ? 'انجام شد' : 'Done') : result.status === 'exists' ? (fa ? 'مقصد موجود است؛ نام دیگری انتخاب کنید یا جایگزینی را بزنید.' : 'Destination exists; choose a different name or replace.') : (fa ? 'عملیات انجام نشد؛ منبع یا دسترسی را بررسی کنید.' : 'Operation failed; check the source and access.')}</p>)}
          {replacements.length > 0 && <Button variant="destructive" disabled={busy} onClick={() => mutate(true)}>{fa ? 'جایگزینی فقط مقصدهای موجود در فهرست بالا' : 'Replace only the listed existing destinations'}</Button>}
        </div></details>}
        <ul className="grid gap-1">{found.slice(0, visible).map(file => <li key={file.id} className="flex min-w-0 items-center gap-2">
          {folder.mutate && <Checkbox disabled={busy} checked={selected.has(file.id)} aria-label={(fa ? 'انتخاب ' : 'Select ') + file.path} onCheckedChange={value => { setResults([]); setReplacements([]); setSelected(old => { const next = new Set(old); if (value) next.add(file.id); else next.delete(file.id); return next; }); }} />}
          <Button variant="ghost" disabled={busy} className="h-auto min-h-12 min-w-0 flex-1 justify-start whitespace-normal text-start" onClick={() => {
            if (file.kind === 'directory') { setQuery(file.path + '/'); return; }
            void run(async () => { const result = await folder.open(file.id); if (!result) throw new Error(); onOpen(result); setOpen(false); });
          }}><bdi className="break-all">{file.kind === 'directory' ? '📁 ' : ''}{file.path}</bdi></Button>
          {folder.info && file.kind !== 'directory' && <Button disabled={busy} variant="ghost" onClick={() => { void run(async () => setInfo(await folder.info!(file.id))); }}>{fa ? 'اطلاعات' : 'Info'}</Button>}
        </li>)}</ul>
        {found.length > visible && <Button variant="outline" onClick={() => setVisible(value => value + 200)}>{fa ? `نمایش ۲۰۰ مورد بعدی؛ ${found.length.toLocaleString(locale)} مورد در نتیجه` : `Show 200 more; ${found.length} entries in results`}</Button>}
        {!found.length && <p>{fa ? 'فایلی پیدا نشد.' : 'No matching files.'}</p>}
        {info && <p className="break-all"><span>{info.size.toLocaleString(locale)} bytes</span><br /><bdi>SHA-256: {info.sha256}</bdi></p>}
      </>}
      {error && <p role="alert">{fa ? 'دسترسی یا عملیات انجام نشد. منبع محفوظ را بررسی و دوباره تلاش کنید.' : 'Access or operation failed. Check the source and try again.'}</p>}
    </DialogContent>
  </Dialog>;
}
