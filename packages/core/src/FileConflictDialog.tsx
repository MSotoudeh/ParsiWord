import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { ProposalText } from './ConnectorDialog';
import { compareMarkdown } from './markdown-diff';
import type { OpenedMarkdown } from './host';
import { useLocale } from './locale';

export type FileConflict = { file: OpenedMarkdown; base: string | null; local: string; identity: symbol };
export function FileConflictDialog({ conflict, onClose, onUseFile, onKeepLocal, onRefresh }: {
  conflict: FileConflict; onClose: () => void; onUseFile: () => Promise<boolean>;
  onKeepLocal: (conflict: FileConflict) => Promise<boolean>; onRefresh: () => void;
}) {
  const { locale, dir } = useLocale();
  const fa = locale === 'fa';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const diff = useMemo(() => compareMarkdown(conflict.local, conflict.file.text), [conflict]);
  return <Dialog open onOpenChange={next => { if (!next && !busy) onClose(); }}>
    <DialogContent dir={dir} className="max-h-[90dvh] overflow-auto sm:max-w-3xl">
      <DialogTitle>{fa ? 'بررسی نسخه‌های فایل' : 'Review file versions'}</DialogTitle>
      <DialogDescription>{fa ? 'نسخهٔ فایل ممکن است بیرون از برنامه تغییر کرده باشد. پیش از هر جایگزینی، هر دو متن را بررسی کنید.' : 'The file may have changed outside the app. Review both texts before replacing either version.'}</DialogDescription>
      <bdi className="min-w-0 break-all">{conflict.file.sourceName}</bdi>
      {conflict.base !== null && <details><summary className="min-h-12 cursor-pointer py-3">{fa ? 'نسخهٔ پایهٔ آخرین اتصال' : 'Base version from last connection'}</summary><ProposalText text={conflict.base} /></details>}
      <div className="grid gap-3 sm:grid-cols-2">
        <section><h3>{fa ? 'پیش‌نویس شما' : 'Your local draft'}</h3><ProposalText text={conflict.local} side={diff.original} /></section>
        <section><h3>{fa ? 'نسخهٔ فعلی فایل' : 'Current file version'}</h3><ProposalText text={conflict.file.text} side={diff.modified} /></section>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button className="h-auto min-h-12 whitespace-normal text-start" disabled={busy} variant="outline" onClick={() => { if (busy) return; setBusy(true); setError(false); void onUseFile().then(ok => setError(!ok)).catch(() => setError(true)).finally(() => setBusy(false)); }}>{fa ? 'بازکردن نسخهٔ فایل؛ حفظ پیش‌نویس قبلی' : 'Open file version; preserve previous draft'}</Button>
        {conflict.file.saveOriginal && <Button className="h-auto min-h-12 whitespace-normal text-start" disabled={busy} variant="destructive" onClick={() => {
          if (busy) return;
          setBusy(true); setError(false);
          void onKeepLocal(conflict).then(ok => setError(!ok)).catch(() => setError(true)).finally(() => setBusy(false));
        }}>{fa ? 'جایگزینی فایل با پیش‌نویس من' : 'Replace file with my draft'}</Button>}
        <Button className="h-auto min-h-12 whitespace-normal text-start" disabled={busy} variant="outline" onClick={() => { setError(false); onRefresh(); }}>{fa ? 'دریافت دوبارهٔ نسخهٔ فایل' : 'Refresh file version'}</Button>
        <Button className="h-auto min-h-12 whitespace-normal text-start" disabled={busy} variant="ghost" onClick={onClose}>{fa ? 'ادامه با پیش‌نویس' : 'Continue with draft'}</Button>
      </div>
      {error && <p role="alert">{fa ? 'نسخه یا دسترسی دوباره تغییر کرد. فایل را تازه‌سازی کنید؛ پیش‌نویس شما محفوظ است.' : 'The version or access changed again. Refresh the file; your local draft is preserved.'}</p>}
    </DialogContent>
  </Dialog>;
}
