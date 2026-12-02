import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { ProposalText } from './ConnectorDialog';
import type { RegexResult } from './regex-task';
import { useLocale } from './locale';
export function TextTools({ capture, apply }: { capture: () => { text: string; identity: symbol }; apply: (base: { text: string; identity: symbol }, next: string) => boolean }) {
  const { locale, dir } = useLocale(); const fa = locale === 'fa';
  const [open, setOpen] = useState(false), [pattern, setPattern] = useState(''), [replacement, setReplacement] = useState(''), [matchCase, setMatchCase] = useState(false), [multiline, setMultiline] = useState(true);
  const [base, setBase] = useState<ReturnType<typeof capture> | null>(null), [result, setResult] = useState<RegexResult | null>(null), [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const worker = useRef<Worker | null>(null), timeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stop = () => { worker.current?.terminate(); worker.current = null; if (timeout.current) clearTimeout(timeout.current); };
  useEffect(() => () => stop(), []);
  const reset = () => { stop(); setBusy(false); setResult(null); setMessage(''); };
  return <Dialog open={open} onOpenChange={value => { reset(); setOpen(value); setBase(value ? capture() : null); }}>
    <DialogTrigger asChild><Button variant="ghost" size="sm">{fa ? 'جایگزینی پیشرفته' : 'Advanced replace'}</Button></DialogTrigger>
    <DialogContent dir={dir} className="max-h-[90dvh] overflow-auto sm:max-w-2xl">
      <DialogTitle>{fa ? 'عبارت منظم با پیش‌نمایش' : 'Regular expressions with preview'}</DialogTitle>
      <DialogDescription>{fa ? 'ابتدا نتیجه را بررسی کنید؛ همهٔ جایگزینی‌ها با یک عمل در همین سند اعمال می‌شوند.' : 'Review the result first. All replacements are applied as one edit in this document.'}</DialogDescription>
      <label>{fa ? 'الگوی Regex' : 'Regex pattern'}<Input dir="ltr" value={pattern} maxLength={2000} onChange={event => { reset(); setPattern(event.target.value); }} /></label>
      <label>{fa ? 'متن جایگزین؛ گروه‌ها مانند $1' : 'Replacement; groups such as $1'}<Textarea value={replacement} maxLength={4000} onChange={event => { reset(); setReplacement(event.target.value); }} /></label>
      <label className="flex min-h-12 items-center gap-3"><Checkbox checked={matchCase} onCheckedChange={value => { reset(); setMatchCase(value === true); }} />{fa ? 'تطبیق بزرگی حروف' : 'Match case'}</label>
      <label className="flex min-h-12 items-center gap-3"><Checkbox checked={multiline} onCheckedChange={value => { reset(); setMultiline(value === true); }} />{fa ? 'شروع و پایان هر خط با ^ و $' : '^ and $ match each line'}</label>
      <div className="flex flex-wrap gap-2"><Button disabled={busy || !pattern || !base} onClick={() => {
        stop(); setResult(null); setBusy(true); setMessage('');
        const active = new Worker(new URL('./regex.worker.ts', import.meta.url), { type: 'module' }); worker.current = active;
        const fail = () => { if (worker.current !== active) return; stop(); setBusy(false); setMessage(fa ? 'الگو نامعتبر، پرهزینه یا نتیجه بزرگ‌تر از حد مجاز است.' : 'The pattern is invalid, too expensive, or produces too much text.'); };
        timeout.current = setTimeout(fail, 1500);
        active.onerror = fail;
        active.onmessage = event => { if (worker.current !== active) return; if (event.data.error) { fail(); return; } setResult(event.data.result); setBusy(false); stop(); };
        active.postMessage({ text: base!.text, pattern, replacement, matchCase, multiline });
      }}>{fa ? 'پیش‌نمایش جایگزینی' : 'Preview replacement'}</Button>
      {busy && <Button variant="outline" onClick={reset}>{fa ? 'لغو' : 'Cancel'}</Button>}</div>
      {result && <><p>{result.count.toLocaleString(locale)} {fa ? 'تطبیق؛ حداکثر ۲۰۰ بازه در فهرست' : 'matches; up to 200 ranges listed'}</p><details><summary>{fa ? 'بازه‌های متن اصلی' : 'Original text ranges'}</summary><ol className="max-h-40 overflow-auto">{result.matches.map((match, index) => <li key={index}><bdi>{match.from}–{match.to}</bdi>: {match.text || '∅'}</li>)}</ol></details><ProposalText text={result.next} />
        <Button disabled={!result.count} onClick={() => { if (base && apply(base, result.next)) { setResult(null); setBase(capture()); setMessage(fa ? 'جایگزینی اعمال شد.' : 'Replacement applied.'); } else setMessage(fa ? 'نسخهٔ سند تغییر کرده است. پنجره را ببندید و دوباره باز کنید.' : 'The document changed. Close this dialog and reopen it.'); }}>{fa ? 'اعمال نتیجهٔ بررسی‌شده' : 'Apply reviewed result'}</Button></>}
      {message && <p role="status">{message}</p>}
    </DialogContent>
  </Dialog>;
}
