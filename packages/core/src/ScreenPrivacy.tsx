import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import type { EditorHost } from './host';
import { useLocale } from './locale';
export function ScreenPrivacy({ service }: { service: NonNullable<EditorHost['screenPrivacy']> }) {
  const { locale, dir } = useLocale(); const fa = locale === 'fa';
  const [open, setOpen] = useState(false), [value, setValue] = useState<boolean | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(false);
  useEffect(() => { if (!open) return; let active = true; setValue(null); setError(false); void service.get().then(next => { if (active) setValue(next); }).catch(() => { if (active) setError(true); }); return () => { active = false; }; }, [open, service]);
  return <Dialog open={open} onOpenChange={setOpen}><DialogTrigger asChild><Button variant="ghost" size="sm">{fa ? 'حریم صفحه' : 'Screen privacy'}</Button></DialogTrigger><DialogContent dir={dir}><DialogTitle>{fa ? 'حریم صفحه' : 'Screen privacy'}</DialogTitle><DialogDescription>{fa ? 'جلوگیری از عکس و ضبط صفحه و پنهان‌کردن پیش‌نمایش برنامه در صفحهٔ برنامه‌های اخیر اندروید.' : 'Block screenshots and screen recording, and hide this app in Android recent-app previews.'}</DialogDescription><label className="flex min-h-12 items-center gap-3"><Checkbox checked={value ?? false} disabled={busy || value === null} onCheckedChange={next => { setBusy(true); setError(false); void service.set(next === true).then(() => setValue(next === true)).catch(() => setError(true)).finally(() => setBusy(false)); }} />{fa ? 'محافظت از محتوای صفحه' : 'Protect screen content'}</label>{error && <p role="alert">{fa ? 'تنظیم حریم صفحه انجام نشد.' : 'Could not update screen privacy.'}</p>}</DialogContent></Dialog>;
}
