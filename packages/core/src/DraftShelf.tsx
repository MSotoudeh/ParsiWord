import { useState } from 'react';
import { History } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { useLocale } from './locale';

export type ArchivedDraft = { id: string; markdown: string; title: string; timestamp: number };
const key = 'parsiword-recovery-v1';

export function readArchivedDrafts(): ArchivedDraft[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(value) ? value.filter(item => item && typeof item.id === 'string'
      && typeof item.markdown === 'string' && typeof item.title === 'string' && Number.isFinite(item.timestamp)) : [];
  } catch {
    return [];
  }
}

export function writeArchivedDrafts(drafts: ArchivedDraft[]) {
  localStorage.setItem(key, JSON.stringify(drafts));
}

export function DraftShelf({ drafts, onOpen, onRemove }: {
  drafts: ArchivedDraft[];
  onOpen: (draft: ArchivedDraft) => void;
  onRemove: (draft: ArchivedDraft) => void;
}) {
  const { locale, dir } = useLocale();
  const [open, setOpen] = useState(false);
  const label = locale === 'fa' ? 'پیش‌نویس‌های قبلی' : 'Previous drafts';
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button variant="ghost" size="sm"><History aria-hidden="true" />{label}</Button></DialogTrigger>
    <DialogContent aria-describedby={undefined} dir={dir} className="max-h-[75dvh] overflow-auto">
      <DialogTitle>{label}</DialogTitle>
      <ul className="grid gap-2">
        {drafts.map(draft => <li key={draft.id} className="flex min-w-0 items-center justify-between gap-2 border-b pb-2">
          <Button className="h-auto min-h-10 min-w-0 justify-start whitespace-normal text-start" variant="ghost" onClick={() => { onOpen(draft); setOpen(false); }}>
            <bdi className="break-all">{draft.title || (locale === 'fa' ? 'بدون عنوان' : 'Untitled')}</bdi>
            <time className="text-xs text-muted-foreground">{new Date(draft.timestamp).toLocaleDateString(locale)}</time>
          </Button>
          <Button variant="ghost" size="sm" aria-label={`${locale === 'fa' ? 'حذف پیش‌نویس' : 'Remove draft'} ${draft.title}`} onClick={() => onRemove(draft)}>
            {locale === 'fa' ? 'حذف' : 'Remove'}
          </Button>
        </li>)}
      </ul>
    </DialogContent>
  </Dialog>;
}
