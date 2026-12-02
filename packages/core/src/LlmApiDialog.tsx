import { useEffect, useMemo, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { ProposalText } from './ConnectorDialog';
import type { AiEditSnapshot } from './ai-edit';
import { compareMarkdown } from './markdown-diff';
import { LlmError, llmUrl, requestLlm, MAX_LLM_INPUT, type LlmProvider, type LlmTransport, type LlmErrorCode } from './llm-api';
import { useLocale } from './locale';

const errors: Record<LlmErrorCode, [string, string]> = {
  config: ['نشانی، مدل، کلید و محدودیت‌ها را بررسی کنید.', 'Check the endpoint, model, key and limits.'],
  network: ['ارتباط برقرار نشد. شبکه و مجوز CORS سرور را بررسی کنید؛ نسخهٔ بومی به CORS وابسته نیست.', 'Connection failed. Check the network and server CORS policy; native requests do not require CORS.'],
  timeout: ['مهلت درخواست تمام شد؛ متن شما تغییر نکرد.', 'The request timed out; your text was preserved.'],
  cancelled: ['درخواست لغو شد.', 'Request cancelled.'],
  auth: ['کلید یا مجوز دسترسی پذیرفته نشد.', 'The API key or access permission was rejected.'],
  rate: ['محدودیت درخواست یا اعتبار حساب؛ کمی بعد دوباره امتحان کنید.', 'Rate or quota limit reached. Try again later.'],
  server: ['سرور درخواست را نپذیرفت. مدل و سازگاری API را بررسی کنید.', 'The server rejected the request. Check the model and API compatibility.'],
  response: ['پاسخ متنی معتبر دریافت نشد؛ متن سند تغییر نکرد.', 'No valid text response was received; your document was preserved.'],
  incomplete: ['پاسخ کامل نیست. سقف توکن یا اندازهٔ متن را تنظیم و دوباره ارسال کنید.', 'The response is incomplete. Adjust the token limit or text size and send again.'],
  refused: ['مدل پاسخ قابل اعمال ارائه نکرد.', 'The model did not provide an applicable response.'],
  'too-large': ['پاسخ از سقف اندازه بیشتر بود؛ بخش کوچک‌تری ارسال کنید.', 'The response exceeded the size limit. Send a smaller selection.'],
};
export function LlmApiDialog({ capture, apply, transport }: {
  capture: (whole: boolean) => AiEditSnapshot | null;
  apply: (snapshot: AiEditSnapshot, replacement: string) => boolean;
  transport?: LlmTransport;
}) {
  const { locale, dir } = useLocale();
  const fa = locale === 'fa';
  const [open, setOpen] = useState(false);
  const [provider, setProvider] = useState<LlmProvider>('openai');
  const [endpoint, setEndpoint] = useState('https://api.openai.com/v1');
  const [model, setModel] = useState('');
  const [key, setKey] = useState('');
  const [maxTokens, setMaxTokens] = useState(4096);
  const [instruction, setInstruction] = useState('');
  const [snapshot, setSnapshot] = useState<AiEditSnapshot | null>(null);
  const [reply, setReply] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const pending = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const original = snapshot?.base.slice(snapshot.from, snapshot.to) ?? '';
  const diff = useMemo(() => reply === null ? null : compareMarkdown(original, reply), [original, reply]);
  let destination = '';
  try { destination = llmUrl(provider, endpoint); } catch { /* Validation is shown before sending. */ }
  useEffect(() => () => { generation.current++; pending.current?.abort(); }, []);
  const changeOpen = (next: boolean) => {
    generation.current++;
    pending.current?.abort(); pending.current = null;
    setBusy(false); setKey(''); setSnapshot(null); setReply(null); setMessage(''); setInstruction('');
    setOpen(next);
  };
  const send = async () => {
    if (!snapshot || pending.current || reply !== null) return;
    const controller = new AbortController();
    pending.current = controller;
    const current = ++generation.current;
    setBusy(true); setMessage('');
    try {
      const text = await requestLlm({ provider, endpoint, model, apiKey: key, maxTokens }, original, instruction, controller.signal, transport);
      if (current === generation.current) setReply(text);
    } catch (error) {
      if (current === generation.current) setMessage(errors[error instanceof LlmError ? error.code : 'network'][fa ? 0 : 1]);
    } finally { if (current === generation.current) { pending.current = null; setBusy(false); } }
  };
  const locked = busy || reply !== null;
  return <Dialog open={open} onOpenChange={changeOpen}>
    <DialogTrigger asChild><Button variant="ghost" size="sm"><Sparkles aria-hidden="true" />{fa ? 'هوش مصنوعی با API' : 'AI via API'}</Button></DialogTrigger>
    <DialogContent dir={dir} className="max-h-[90dvh] overflow-auto sm:max-w-2xl">
      <DialogTitle>{fa ? 'اتصال مستقیم به مدل' : 'Connect directly to a model'}</DialogTitle>
      <DialogDescription>{fa ? 'فقط متن پیش‌نمایش و دستور شما به مقصد انتخابی ارسال می‌شود. کلید با بستن پنجره پاک می‌شود. استفاده از API تابع اعتبار و هزینهٔ ارائه‌دهنده است.' : 'Only the previewed text and your instruction are sent to the selected endpoint. The key is cleared when you close this dialog. API use requires provider credits and may incur charges.'}</DialogDescription>
      <div className="grid gap-1"><span>{fa ? 'نوع API' : 'API type'}</span>
        <Select value={provider} disabled={locked} onValueChange={value => {
          const next = value as LlmProvider;
          setProvider(next); setEndpoint(next === 'anthropic' ? 'https://api.anthropic.com/v1' : next === 'openai' ? 'https://api.openai.com/v1' : ''); setKey(''); setModel('');
        }}>
          <SelectTrigger aria-label={fa ? 'نوع API' : 'API type'} className="min-h-12 w-full"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="openai">OpenAI Responses</SelectItem><SelectItem value="compatible">OpenAI-compatible</SelectItem><SelectItem value="anthropic">Claude Messages</SelectItem></SelectContent>
        </Select>
      </div>
      <label className="grid gap-1">{fa ? 'نشانی پایهٔ API' : 'API base URL'}<Input dir="ltr" type="url" autoComplete="off" value={endpoint} disabled={locked} placeholder="https://example.com/v1" onChange={event => { setEndpoint(event.target.value); setKey(''); }} /></label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1">{fa ? 'شناسهٔ مدل' : 'Model ID'}<Input dir="ltr" value={model} disabled={locked} maxLength={200} placeholder="model-id" onChange={event => setModel(event.target.value)} /></label>
        <label className="grid gap-1">{fa ? 'کلید API' : 'API key'}<Input dir="ltr" type="password" autoComplete="off" spellCheck={false} value={key} disabled={locked} maxLength={4096} onChange={event => setKey(event.target.value)} /></label>
      </div>
      {provider === 'compatible' && <p className="text-sm text-muted-foreground">{fa ? 'سرویس محلیِ بدون احراز هویت می‌تواند کلید خالی داشته باشد. HTTP فقط برای localhost مجاز است.' : 'Local servers without authentication may use an empty key. HTTP is allowed only for loopback addresses.'}</p>}
      <label className="grid gap-1">{fa ? 'سقف توکن پاسخ' : 'Maximum output tokens'}<Input dir="ltr" type="number" min={256} max={32768} step={256} value={Number.isFinite(maxTokens) ? maxTokens : ''} disabled={locked} onChange={event => setMaxTokens(event.target.valueAsNumber)} /></label>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={locked} onClick={() => { const selected = capture(false); setSnapshot(selected); setMessage(selected ? '' : (fa ? 'ابتدا بخشی از متن منبع را انتخاب کنید.' : 'Select some source text first.')); }}>{fa ? 'متن انتخاب‌شده در منبع' : 'Use source selection'}</Button>
        <Button variant="outline" disabled={locked} onClick={() => { setSnapshot(capture(true)); setMessage(''); }}>{fa ? 'تمام سند' : 'Use entire document'}</Button>
      </div>
      {snapshot && <><h3 className="font-medium">{fa ? 'متن ارسالی' : 'Text to send'}</h3><ProposalText text={original} />
        <p className="text-sm">{original.length.toLocaleString(locale)} / {MAX_LLM_INPUT.toLocaleString(locale)} {fa ? 'نویسه' : 'characters'}</p></>}
      <label className="grid gap-1">{fa ? 'دستور ویرایش' : 'Editing instruction'}<Textarea value={instruction} disabled={locked} maxLength={4000} placeholder={fa ? 'مثلاً: نگارش این بخش را اصلاح کن و ساختار Markdown را حفظ کن.' : 'For example: fix grammar and preserve Markdown formatting.'} onChange={event => setInstruction(event.target.value)} /></label>
      {destination && <p className="break-all text-sm text-muted-foreground"><span>{fa ? 'مقصد: ' : 'Destination: '}</span><bdi>{destination}</bdi></p>}
      {reply === null && <Button disabled={busy || !original.trim() || original.length > MAX_LLM_INPUT || !instruction.trim() || !model.trim() || !destination || (provider !== 'compatible' && !key.trim())} onClick={() => { void send(); }}>{fa ? 'ارسال و دریافت پیشنهاد' : 'Send and get suggestion'}</Button>}
      {busy && <div className="flex items-center gap-2"><p role="status">{fa ? 'در حال دریافت پاسخ…' : 'Waiting for response…'}</p><Button variant="outline" onClick={() => pending.current?.abort()}>{fa ? 'لغو درخواست' : 'Cancel request'}</Button></div>}
      {reply !== null && <>
        <h3 className="font-medium">{fa ? 'بررسی تغییرات' : 'Review changes'}</h3>
        <div className="grid gap-2 sm:grid-cols-2"><ProposalText text={original} side={diff?.original} /><ProposalText text={reply} side={diff?.modified} /></div>
        <div className="flex flex-wrap gap-2"><Button onClick={() => {
          if (!snapshot || !apply(snapshot, reply)) { setMessage(fa ? 'سند تغییر کرده یا در حالت مطالعه است. پیشنهاد را رد کنید و متن فعلی را دوباره انتخاب کنید.' : 'The document changed or is in reading mode. Discard this suggestion and select the current text again.'); return; }
          setReply(null); setSnapshot(null); setMessage(fa ? 'پیشنهاد در متن اعمال شد؛ برای ثبت در اصل، فایل را ذخیره کنید.' : 'Suggestion applied. Save the file to update the original.');
        }}>{fa ? 'پذیرش پیشنهاد' : 'Apply suggestion'}</Button><Button variant="outline" onClick={() => { setReply(null); setMessage(''); }}>{fa ? 'رد پیشنهاد' : 'Discard suggestion'}</Button></div>
      </>}
      {message && <p role="status">{message}</p>}
    </DialogContent>
  </Dialog>;
}
