import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import type { EditorHost, OpenedMarkdown } from './host';
import { findPersianText } from './editor-search';
import { useLocale } from './locale';

type Entry = Awaited<ReturnType<NonNullable<EditorHost['localDocuments']>>>[number];
export function LocalDocuments({ list, onOpen, currentDocId }: { currentDocId: string; list: NonNullable<EditorHost['localDocuments']>; onOpen: (file: OpenedMarkdown) => void }) {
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
      <DialogDescription>{fa ? 'نسخه‌های محلیِ متن. برای ذخیره روی فایل اصلی، آن فایل را دوباره از انتخابگر باز کنید.' : 'Local text copies. To save to an original file, reopen it with the file picker.'}</DialogDescription>
      <Input value={query} onChange={event => setQuery(event.target.value)} aria-label={fa ? 'جست‌وجوی عنوان سند' : 'Find a document by title'} />
      {busy && <p role="status">{fa ? 'در حال خواندن…' : 'Loading…'}</p>}
      {error && <p role="alert">{fa ? 'فهرست اسناد خوانده نشد.' : 'Could not load documents.'}</p>}
      <ul className="grid gap-2">{entries.filter(item => !query.trim() || findPersianText(item.settings.title, query.trim()).length > 0).map(item => <li key={item.docId}>
        <Button variant="ghost" className="h-auto min-h-12 w-full flex-col items-start whitespace-normal text-start" onClick={() => {
          onOpen({ docId: item.docId, name: item.settings.title, text: item.markdown, sourceName: item.sourceName, settings: item.settings }); setOpen(false);
        }}>
          <bdi>{item.settings.title || (fa ? 'بدون عنوان' : 'Untitled')}</bdi>
          {item.sourceName && <bdi className="text-xs text-muted-foreground">{item.sourceName}</bdi>}
          <time className="text-xs text-muted-foreground">{new Date(item.updatedAt).toLocaleString(locale)}</time>
        </Button>
      </li>)}</ul>
      {!busy && !error && !entries.length && <p>{fa ? 'سند دیگری ذخیره نشده است.' : 'No other saved documents.'}</p>}
    </DialogContent>
  </Dialog>;
}
