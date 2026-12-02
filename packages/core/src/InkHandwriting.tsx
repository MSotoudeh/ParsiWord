import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { EditorHost } from './host';
import type { InkStroke } from './ink-model';
import { useLocale } from './locale';
export function InkHandwriting({ service, strokes, insert }: { service: NonNullable<EditorHost['handwriting']>; strokes: () => InkStroke[]; insert: (text: string) => boolean }) {
  const { locale } = useLocale(); const fa = locale === 'fa';
  const [language, setLanguage] = useState<'fa' | 'en'>(fa ? 'fa' : 'en'), [busy, setBusy] = useState(false), [text, setText] = useState(''), [candidates, setCandidates] = useState<string[]>([]), [message, setMessage] = useState('');
  const run = async (action: () => Promise<void>) => {
    setBusy(true); setMessage('');
    try { await action(); } catch { setMessage(fa ? 'عملیات انجام نشد. مدل زبان را دانلود کنید؛ برای تشخیص از طرح تازه با قلم معمولی و بدون پاک‌کن استفاده کنید.' : 'Could not complete the operation. Download the language model and use a fresh sketch with pen strokes only.'); }
    finally { setBusy(false); }
  };
  return <details className="space-y-2 rounded border p-3"><summary className="cursor-pointer py-2">{fa ? 'تبدیل دست‌خط به متن' : 'Handwriting to text'}</summary>
    <p className="text-sm">{fa ? 'مدل با انتخاب شما از Google دانلود می‌شود. تشخیص روی دستگاه انجام می‌شود؛ متن پیشنهادی را پیش از درج بازبینی کنید.' : 'The language model is downloaded from Google when you choose. Recognition runs on this device. Review the suggested text before inserting it.'}</p>
    <Select value={language} disabled={busy} onValueChange={value => { setLanguage(value as 'fa' | 'en'); setText(''); setCandidates([]); }}><SelectTrigger aria-label={fa ? 'زبان دست‌خط' : 'Handwriting language'}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="fa">فارسی</SelectItem><SelectItem value="en">English</SelectItem></SelectContent></Select>
    <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={busy} onClick={() => { void run(async () => { await service.download(language); setMessage(fa ? 'مدل زبان آماده است.' : 'Language model is ready.'); }); }}>{fa ? 'دانلود مدل زبان' : 'Download language model'}</Button>
      <Button variant="outline" disabled={busy} onClick={() => { void run(async () => { const result = await service.recognize(strokes(), language); setCandidates(result); setText(result[0] ?? ''); if (!result.length) setMessage(fa ? 'متنی تشخیص داده نشد.' : 'No text recognized.'); }); }}>{fa ? 'تشخیص دست‌خط' : 'Recognize handwriting'}</Button></div>
    {candidates.length > 1 && <div className="flex flex-wrap gap-2">{candidates.map((candidate, index) => <Button variant="outline" size="sm" disabled={busy} key={index} onClick={() => setText(candidate)}>{candidate.slice(0, 100)}</Button>)}</div>}
    {candidates.length > 0 && <><Textarea dir="auto" aria-label={fa ? 'بازبینی متن دست‌خط' : 'Review recognized text'} value={text} maxLength={10000} onChange={event => setText(event.target.value)} /><Button disabled={busy || !text.trim()} onClick={() => { if (insert(text)) { setText(''); setCandidates([]); setMessage(fa ? 'متن تأییدشده درج شد.' : 'Reviewed text inserted.'); } else setMessage(fa ? 'نسخه یا اندازهٔ سند تغییر کرده است؛ متن را کپی و جای درج را دوباره انتخاب کنید.' : 'Document version or size changed. Copy the text and choose the insertion point again.'); }}>{fa ? 'درج متن تأییدشده' : 'Insert reviewed text'}</Button></>}
    {busy && <p role="status">{fa ? 'در حال پردازش…' : 'Processing…'}</p>}{message && <p role="status">{message}</p>}
  </details>;
}
