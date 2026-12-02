import { Star } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import type { EditorHost, OpenedMarkdown } from './host';
import { findPersianText } from './editor-search';
import { useLocale } from './locale';

type Entry = Awaited<ReturnType<NonNullable<EditorHost['localDocuments']>>>[number];
export function LocalDocuments({ list, onOpen, currentDocId, favorite }: { favorite?: EditorHost['setDocumentFavorite']; currentDocId: string; list: NonNullable<EditorHost['localDocuments']>; onOpen: (file: OpenedMarkdown) => void }) {
  const { locale, dir } = useLocale();
  const fa = locale === 'fa';
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const label = fa ? 'اسناد روی دستگاه' : 'Documents on this device';
  return <Dialog open={open} onOpenChange={next => {
    setOpen(next);
    if (!next) return;
    setQuery(''); setError(false); setBusy(true);
    void list().then(items => setEntries(items.filter(item => item.docId !== currentDocId))).catch(() => setError(true)).finally(() => setBusy(false));
  }}>
    <DialogTrigger asChild><Button variant="outline" size="sm">{label}</Button></DialogTrigger>
    <DialogContent dir={dir} className="max-h-[80dvh] overflow-auto">
      <DialogTitle>{label}</DialogTitle>
      <DialogDescription>{fa ? 'پیش‌نویس‌های محفوظ؛ در سند دارای مرجع فایل، با «اتصال دوباره به اصل» مجوز و نسخهٔ فایل بررسی می‌شوند.' : 'Saved local drafts. For a linked file, use Reconnect original to check its permission and version.'}</DialogDescription>
      <Input value={query} onChange={event => setQuery(event.target.value)} aria-label={fa ? 'جست‌وجوی عنوان سند' : 'Find a document by title'} />
      {busy && <p role="status">{fa ? 'در حال خواندن…' : 'Loading…'}</p>}
      {error && <p role="alert">{fa ? 'فهرست اسناد خوانده نشد.' : 'Could not load documents.'}</p>}
      <ul className="grid gap-2">{entries.filter(item => !query.trim() || findPersianText(item.settings.title, query.trim()).length > 0).map(item => <li key={item.docId} className="flex items-center gap-2">
        <Button variant="ghost" className="h-auto min-h-12 min-w-0 flex-1 flex-col items-start whitespace-normal text-start" onClick={() => {
          onOpen({ docId: item.docId, name: item.settings.title, text: item.markdown, sourceName: item.sourceName, sourceId: item.sourceId, diskText: item.diskText, settings: item.settings }); setOpen(false);
        }}>
          <bdi className="max-w-full break-all" id={`local-document-${item.docId}`}>{item.settings.title || (fa ? 'بدون عنوان' : 'Untitled')}</bdi>
          {item.sourceName && <bdi className="max-w-full break-all text-xs text-muted-foreground">{item.sourceName}</bdi>}
          {item.openCount !== undefined && <small className="text-muted-foreground">{fa ? `بازشده ${item.openCount.toLocaleString(locale)} بار` : `Opened ${item.openCount.toLocaleString(locale)} times`}</small>}
          <time className="text-xs text-muted-foreground">{new Date(item.openedAt ?? item.updatedAt).toLocaleString(locale)}</time>
        </Button>
        {favorite && <Button variant="ghost" size="icon" className="min-h-12 min-w-12" disabled={busy} aria-pressed={!!item.favorite} aria-describedby={`local-document-${item.docId}`} aria-label={fa ? 'سنجاق کردن سند' : 'Pin document'} onClick={() => {
          setBusy(true); setError(false);
          void favorite(item.docId, !item.favorite).then(() => list()).then(items => setEntries(items.filter(row => row.docId !== currentDocId))).catch(() => setError(true)).finally(() => setBusy(false));
        }}><Star aria-hidden="true" fill={item.favorite ? 'currentColor' : 'none'} /></Button>}
      </li>)}</ul>
      {!busy && !error && !entries.length && <p>{fa ? 'سند دیگری ذخیره نشده است.' : 'No other saved documents.'}</p>}
    </DialogContent>
  </Dialog>;
}
