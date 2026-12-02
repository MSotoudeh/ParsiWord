import { useMemo, useState } from 'react';
import { Plug } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { compareMarkdown, type DiffSide } from './markdown-diff';
import { useLocale } from './locale';

import type { AiEditSnapshot } from './ai-edit';
type Proposal = { id: string; text: string };

export function ProposalText({ text, side }: { text: string; side?: DiffSide }) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  return <pre dir="auto" className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-md border p-3 text-sm">
    {lines.map((line, index) => {
      const change = side?.lines.get(index);
      const content = line + (index + 1 === lines.length ? '' : '\n');
      if (change?.kind === 'insert') return <ins key={index} className="bg-emerald-500/15">{content}</ins>;
      if (change?.kind === 'delete') return <del key={index} className="bg-red-500/15">{content}</del>;
      return <span key={index}>{content}</span>;
    })}
  </pre>;
}

export function ConnectorDialog({ capture, apply }: {
  capture: (whole: boolean) => AiEditSnapshot | null;
  apply: (snapshot: AiEditSnapshot, replacement: string) => boolean;
}) {
  const { locale, dir } = useLocale();
  const fa = locale === 'fa';
  const [endpoint, setEndpoint] = useState('');
  const [token, setToken] = useState('');
  const [share, setShare] = useState<{ origin: string; id: string; snapshot: AiEditSnapshot } | null>(null);
  const [snapshot, setSnapshot] = useState<AiEditSnapshot | null>(null);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [accepted, setAccepted] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const title = fa ? 'اتصال ChatGPT و Claude' : 'Connect ChatGPT and Claude';
  const current = share?.snapshot ?? snapshot;
  const original = current ? current.base.slice(current.from, current.to) : '';
  const diff = useMemo(() => proposal ? compareMarkdown(original, proposal.text) : null, [original, proposal]);
  const service = () => {
    const url = new URL(endpoint);
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/mcp' || url.search || url.hash) throw new Error();
    return url;
  };
  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try { await action(); }
    catch { setMessage(fa ? 'ارتباط انجام نشد. نشانی، توکن و وضعیت اشتراک را بررسی کنید.' : 'Could not complete the request. Check the URL, token and share status.'); }
    finally { setBusy(false); }
  };
  const request = async (origin: string, path: string, method: string, data?: object) => {
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), 12000);
    try {
      const response = await fetch(new URL(path, origin), {
        method, redirect: 'error', cache: 'no-store', signal: timeout.signal,
        headers: { 'Authorization': `Bearer ${token.trim()}`, ...(data ? { 'Content-Type': 'application/json' } : {}) },
        body: data ? JSON.stringify(data) : undefined,
      });
      if (!response.ok) throw new Error();
      return await response.json();
    } finally {
      clearTimeout(timer);
    }
  };
  const setScope = (whole: boolean) => {
    setSnapshot(capture(whole));
    setMessage('');
  };
  const status = (item: Proposal, value: 'applied' | 'rejected') => run(async () => {
    if (!share) return;
    await request(share.origin, `/device/shares/${share.id}/proposals/${item.id}`, 'PATCH', { status: value });
    setProposal(null);
    setProposals(items => items.filter(row => row.id !== item.id));
  });

  return <Dialog>
    <DialogTrigger asChild><Button variant="ghost" size="sm"><Plug aria-hidden="true" />{title}</Button></DialogTrigger>
    <DialogContent dir={dir} className="max-h-[90dvh] overflow-auto sm:max-w-2xl">
      <DialogTitle>{title}</DialogTitle>
      <DialogDescription>{fa ? 'نشانی سرور خصوصی MCP و توکن دستگاه را وارد کنید. همان نشانی را در تنظیمات کانکتور ChatGPT یا Claude اضافه کنید.' : 'Enter your private MCP server URL and device token. Add the same URL in ChatGPT or Claude connector settings.'}</DialogDescription>
      <div className="grid gap-2 sm:grid-cols-2">
        <Input dir="ltr" type="url" value={endpoint} onChange={event => setEndpoint(event.target.value)} disabled={!!share || busy} aria-label={fa ? 'نشانی سرور MCP' : 'MCP server URL'} placeholder="https://example.com/mcp" />
        <Input dir="ltr" type="password" autoComplete="off" value={token} onChange={event => setToken(event.target.value)} disabled={busy} aria-label={fa ? 'توکن دستگاه' : 'Device token'} placeholder={fa ? 'توکن دستگاه' : 'Device token'} />
      </div>
      {!share && <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => setScope(false)}>{fa ? 'متن انتخاب‌شده در منبع' : 'Use selection in source'}</Button>
        <Button variant="outline" size="sm" onClick={() => setScope(true)}>{fa ? 'تمام سند' : 'Use entire document'}</Button>
      </div>}
      {current && !proposal && <ProposalText text={original} />}
      {!share && <Button disabled={!snapshot || !original.trim() || original.length > 30000 || !token.trim() || busy} onClick={() => { void run(async () => {
        if (!snapshot) return;
        const origin = service().origin;
        const { id } = await request(origin, '/device/shares', 'POST', { title: '', text: original });
        if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) throw new Error();
        setShare({ origin, id, snapshot });
        setAccepted([]);
      }); }}>{fa ? 'اشتراک همین متن برای ۲۴ ساعت' : 'Share this text for 24 hours'}</Button>}
      {!share && current && original.length > 30000 && <p role="status">{fa ? 'برای اشتراک، حداکثر ۳۰٬۰۰۰ نویسه انتخاب کنید.' : 'Select up to 30,000 characters to share.'}</p>}
      {share && <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={busy} onClick={() => { void run(async () => {
          const rows: unknown = await request(share.origin, `/device/shares/${share.id}/proposals`, 'GET');
          if (!Array.isArray(rows) || !rows.every(row => /^[0-9a-f-]{36}$/.test(row?.id) && typeof row.text === 'string' && row.text.length <= 30000)) throw new Error();
          setProposals(rows);
          setMessage(rows.length ? '' : (fa ? 'پیشنهادی در صف نیست.' : 'No pending proposals.'));
        }); }}>{fa ? 'دریافت پیشنهادها' : 'Get proposals'}</Button>
        <Button variant="outline" disabled={busy} onClick={() => { void run(async () => {
          await request(share.origin, `/device/shares/${share.id}`, 'DELETE');
          setShare(null); setSnapshot(null); setProposal(null); setProposals([]);
        }); }}>{fa ? 'لغو اشتراک' : 'Revoke share'}</Button>
      </div>}
      {proposals.map((item, index) => <Button key={item.id} variant={proposal?.id === item.id ? 'default' : 'ghost'} onClick={() => setProposal(item)}>
        {fa ? 'پیشنهاد' : 'Proposal'} {index + 1}
      </Button>)}
      {proposal && share && <div className="grid gap-2">
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="grid min-w-0 gap-1"><h3 className="font-medium">{fa ? 'نسخهٔ مشترک' : 'Shared original'}</h3><ProposalText text={original} side={diff?.original} /></div>
          <div className="grid min-w-0 gap-1"><h3 className="font-medium">{fa ? 'متن جایگزین پیشنهادی' : 'Proposed replacement'}</h3><ProposalText text={proposal.text} side={diff?.modified} /></div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy} onClick={() => {
            if (!accepted.includes(proposal.id)) {
              if (!apply(share.snapshot, proposal.text)) {
                setMessage(fa ? 'سند از زمان اشتراک تغییر کرده است. نسخهٔ فعلی را دوباره به اشتراک بگذارید.' : 'The document changed since sharing. Share the current version to continue.');
                return;
              }
              setAccepted(list => [...list, proposal.id]);
            }
            void status(proposal, 'applied');
          }}>{accepted.includes(proposal.id) ? (fa ? 'ثبت دوبارهٔ وضعیت' : 'Retry status update') : (fa ? 'پذیرش پیشنهاد' : 'Apply proposal')}</Button>
          <Button variant="outline" disabled={busy || accepted.includes(proposal.id)} onClick={() => { void status(proposal, 'rejected'); }}>{fa ? 'رد پیشنهاد' : 'Reject proposal'}</Button>
        </div>
      </div>}
      {message && <p role="status" className="text-sm">{message}</p>}
    </DialogContent>
  </Dialog>;
}
