import { useRef, useState } from 'react';
import { Archive } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { exportWorkspace, importWorkspace, type PortableDocument } from './workspace-package';
import type { EditorHost } from './host';
import { useLocale } from './locale';

export function WorkspaceTransfer({ host, current }: { host: EditorHost; current: () => PortableDocument & { docId: string } }) {
  const { locale, dir } = useLocale();
  const fa = locale === 'fa';
  const [open, setOpen] = useState(false);
  const [encrypt, setEncrypt] = useState(false);
  const [all, setAll] = useState(false);
  const [password, setPassword] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<PortableDocument[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); setMessage('');
    try { await action(); }
    catch (error) {
      const code = error instanceof Error ? error.message : '';
      setMessage(code === 'PASSWORD_REQUIRED' ? (fa ? 'گذرواژهٔ حداقل ۸ نویسه‌ای لازم است.' : 'Enter a password of at least 8 characters.') : code === 'PASSWORD_OR_DATA_INVALID' ? (fa ? 'گذرواژه درست نیست یا فایل تغییر کرده است.' : 'The password is incorrect or the file has been changed.') : (fa ? 'عملیات انجام نشد. اندازه، قالب فایل و فضای ذخیره‌سازی را بررسی کنید.' : 'Could not complete the operation. Check the file format, size and storage.'));
    } finally { setBusy(false); }
  };
  return <Dialog open={open} onOpenChange={next => {
    if (busy) return;
    setOpen(next); setPassword(''); setFile(null); setPreview([]); setMessage('');
  }}>
    <DialogTrigger asChild><Button variant="ghost" size="sm"><Archive aria-hidden="true" />{fa ? 'پشتیبان و رمزگذاری' : 'Backup and encryption'}</Button></DialogTrigger>
    <DialogContent dir={dir} className="max-h-[90dvh] overflow-auto sm:max-w-2xl">
      <DialogTitle>{fa ? 'پشتیبان قابل انتقال' : 'Portable workspace backup'}</DialogTitle>
      <DialogDescription>{fa ? 'متن و تنظیمات اسناد را ذخیره یا به‌صورت کپی وارد کنید. مرجع فایل، مجوزها و کلیدهای API وارد بسته نمی‌شوند. پیوست‌های نسبیِ خارج از متن در این بستهٔ پشتیبان قرار نمی‌گیرند.' : 'Save documents and their settings, or restore independent copies. File references, permissions and API keys are excluded. Relative attachments outside the text are not included in this workspace backup.'}</DialogDescription>
      {host.localDocuments && <label className="flex min-h-12 items-center gap-3"><Checkbox disabled={busy} checked={all} onCheckedChange={value => setAll(value === true)} />{fa ? 'همهٔ اسناد روی دستگاه (حداکثر ۲۰۰)' : 'All documents on this device (up to 200)'}</label>}
      <label className="flex min-h-12 items-center gap-3"><Checkbox disabled={busy} checked={encrypt} onCheckedChange={value => setEncrypt(value === true)} />{fa ? 'رمزگذاری فایل خروجی' : 'Encrypt the exported file'}</label>
      <label className="grid gap-1">{fa ? 'گذرواژه برای خروجی رمزدار یا بازکردن ورودی' : 'Password for encrypted export or import'}<Input type="password" autoComplete="off" value={password} disabled={busy} onChange={event => setPassword(event.target.value)} maxLength={1024} /></label>
      <Button disabled={busy || encrypt && password.length < 8} onClick={() => { void run(async () => {
        const active = current();
        const documents = all && host.localDocuments ? [...(await host.localDocuments()).filter(doc => doc.docId !== active.docId), active] : [active];
        const portable = await Promise.all(documents.map(async doc => ({ markdown: doc.markdown, settings: doc.settings, ...(host.ink ? { ink: await host.ink.list(doc.docId) } : {}) })));
        const bytes = await exportWorkspace(portable, encrypt ? password : undefined);
        const name = encrypt ? 'ParsiWord-backup.pwe' : 'ParsiWord-backup.pwzip';
        if (host.saveBytes) {
          const saved = await host.saveBytes(bytes, name, { label: 'ParsiWord workspace', extension: encrypt ? 'pwe' : 'pwzip', mime: 'application/octet-stream' });
          if (!saved) return;
        } else {
          const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
          const link = document.createElement('a'); link.href = url; link.download = name; link.click();
          setTimeout(() => URL.revokeObjectURL(url), 30000);
        }
        setMessage(fa ? 'فایل پشتیبان آماده شد.' : 'Backup file created.');
      }); }}>{fa ? 'ذخیرهٔ پشتیبان' : 'Save backup'}</Button>
      <hr />
      <input ref={input} type="file" hidden accept=".pwe,.pwzip,application/zip,application/json" onChange={event => {
        const next = event.target.files?.[0]; setFile(next ?? null); setPreview([]); setMessage(''); event.target.value = '';
      }} />
      <Button variant="outline" disabled={busy || !host.restoreDocuments} onClick={() => input.current?.click()}>{fa ? 'انتخاب فایل پشتیبان' : 'Choose backup file'}</Button>
      {file && <><bdi className="break-all">{file.name}</bdi><Button disabled={busy} variant="outline" onClick={() => { void run(async () => {
        if (file.size > 48 * 1024 * 1024) throw new Error('PACKAGE_TOO_LARGE');
        setPreview(await importWorkspace(new Uint8Array(await file.arrayBuffer()), password || undefined));
      }); }}>{fa ? 'خواندن و بررسی بسته' : 'Read and preview package'}</Button></>}
      {preview.length > 0 && <><p>{fa ? `${preview.length.toLocaleString(locale)} سند به‌صورت کپی تازه وارد می‌شود؛ سندهای موجود حفظ می‌شوند.` : `${preview.length} documents will be added as new copies; existing documents are preserved.`}</p>
        <ul className="max-h-40 overflow-auto">{preview.map((doc, index) => <li key={index}><bdi>{doc.settings.title}</bdi></li>)}</ul>
        <Button disabled={busy || !host.restoreDocuments} onClick={() => { void run(async () => { await host.restoreDocuments!(preview); setPreview([]); setMessage(fa ? 'کپی‌ها به اسناد روی دستگاه افزوده شدند.' : 'Copies added to documents on this device.'); }); }}>{fa ? 'افزودن کپی‌ها' : 'Add document copies'}</Button></>}
      {busy && <p role="status">{fa ? 'در حال پردازش…' : 'Processing…'}</p>}
      {message && <p role="status">{message}</p>}
    </DialogContent>
  </Dialog>;
}
