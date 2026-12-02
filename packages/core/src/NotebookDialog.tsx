import { useMemo, useState } from 'react';
import { FolderOpen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import type { NotebookFolder, OpenedMarkdown } from './host';
import { findPersianText } from './editor-search';
import { useLocale } from './locale';

export function NotebookDialog({ pick, onOpen }: { pick: () => Promise<NotebookFolder | null>; onOpen: (file: OpenedMarkdown) => void }) {
  const { locale, dir } = useLocale();
  const fa = locale === 'fa';
  const [open, setOpen] = useState(false);
  const [folder, setFolder] = useState<NotebookFolder>();
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const sorted = useMemo(() => {
    const compare = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' });
    return folder?.files.slice().sort((left, right) => compare.compare(left.path, right.path)) ?? [];
  }, [folder, locale]);
  const found = sorted.filter(item => !query.trim() || findPersianText(item.path, query.trim()).length > 0);
  const label = fa ? 'دفتر فایل‌ها' : 'Notebook folder';
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button variant="ghost" size="sm"><FolderOpen aria-hidden="true" />{label}</Button></DialogTrigger>
    <DialogContent dir={dir} aria-describedby={undefined} className="max-h-[80dvh] overflow-auto">
      <DialogTitle>{label}</DialogTitle>
      <Button variant="outline" disabled={busy} onClick={async () => {
        setError(false); setBusy(true);
        try {
          const selected = await pick();
          if (selected) { setFolder(selected); setQuery(''); }
        } catch { setError(true); }
        finally { setBusy(false); }
      }}>{folder ? (fa ? 'انتخاب دوبارهٔ پوشه' : 'Choose another folder') : (fa ? 'انتخاب پوشه' : 'Choose a folder')}</Button>
      {folder && <>
        <bdi className="font-medium">{folder.name}</bdi>
        <Input value={query} onChange={event => setQuery(event.target.value)} aria-label={fa ? 'جست‌وجوی نام فایل' : 'Find a file by name'} />
        <ul className="grid gap-1">
          {found.map(file => <li key={file.id}>
            <Button variant="ghost" disabled={busy} className="h-auto min-h-10 w-full justify-start whitespace-normal text-start" onClick={async () => {
              setError(false); setBusy(true);
              try {
                const result = await folder.open(file.id);
                if (result) { onOpen(result); setOpen(false); } else setError(true);
              } catch { setError(true); }
              finally { setBusy(false); }
            }}><bdi className="break-all">{file.path}</bdi></Button>
          </li>)}
        </ul>
        {!found.length && <p className="text-sm text-muted-foreground">{fa ? 'فایلی پیدا نشد.' : 'No matching files.'}</p>}
      </>}
      {error && <p role="alert">{fa ? 'دسترسی به پوشه یا فایل برقرار نشد.' : 'Could not access the folder or file.'}</p>}
    </DialogContent>
  </Dialog>;
}
