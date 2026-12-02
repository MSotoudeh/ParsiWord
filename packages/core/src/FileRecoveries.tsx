import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import type { EditorHost, OpenedMarkdown } from './host';
import { useLocale } from './locale';
export function FileRecoveries({ list, openFile, onOpen }: {
  list: NonNullable<EditorHost['listFileRecoveries']>; openFile: NonNullable<EditorHost['openFileRecovery']>; onOpen: (file: OpenedMarkdown) => void;
}) {
  const { locale, dir } = useLocale();
  const fa = locale === 'fa';
  const [open, setOpen] = useState(false);
  const [files, setFiles] = useState<Awaited<ReturnType<typeof list>>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const title = fa ? 'بازیابی ذخیرهٔ ناموفق' : 'Recover failed saves';
  return <Dialog open={open} onOpenChange={next => {
    setOpen(next);
    if (!next) return;
    setBusy(true); setError(false);
    void list().then(setFiles).catch(() => setError(true)).finally(() => setBusy(false));
  }}>
    <DialogTrigger asChild><Button variant="ghost" size="sm">{title}</Button></DialogTrigger>
    <DialogContent dir={dir} className="max-h-[80dvh] overflow-auto">
      <DialogTitle>{title}</DialogTitle>
      <DialogDescription>{fa ? 'نسخهٔ پیش از نوشتن ناموفق را به‌صورت پیش‌نویس باز کنید و یک کپی ذخیره کنید. فایل اصلی خودکار تغییر نمی‌کند.' : 'Open the version before a failed write as a draft and save a copy. The original file is not changed automatically.'}</DialogDescription>
      {!busy && !files.length && <p>{fa ? 'نسخهٔ بازیابی‌شدنی وجود ندارد.' : 'No failed-save backups.'}</p>}
      {busy && <p role="status">{fa ? 'در حال خواندن…' : 'Loading…'}</p>}
      <ul className="grid gap-2">{files.map(file => <li key={file.id}><Button disabled={busy} className="h-auto min-h-12 w-full flex-col items-start whitespace-normal text-start" variant="outline" onClick={() => {
        setBusy(true); setError(false);
        void openFile(file.id).then(result => { if (!result) throw new Error(); onOpen(result); setOpen(false); }).catch(() => setError(true)).finally(() => setBusy(false));
      }}><bdi>{file.name}</bdi><time>{new Date(file.timestamp).toLocaleString(locale)}</time></Button></li>)}</ul>
      {error && <p role="alert">{fa ? 'خواندن نسخهٔ بازیابی انجام نشد.' : 'Could not read the backup.'}</p>}
    </DialogContent>
  </Dialog>;
}
