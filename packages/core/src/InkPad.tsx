import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { PenLine } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useLocale } from './locale';
import { InkHandwriting } from './InkHandwriting';
import { newDocumentId, type EditorHost } from './host';
import { insideInkLasso, validateInk, inkBlockAnchor, type InkPoint, type InkStroke, type InkRecord } from './ink-model';
import { resolveTextAnchor, textRevision, type TextAnchor } from './text-anchor';
import { captureInkDraft } from './native-ink-session';
import type { ExportSettings } from './document-model';
const width = 960, height = 480;
function draw(context: CanvasRenderingContext2D, stroke: InkStroke, from = 0) {
  context.globalCompositeOperation = stroke.erase ? 'destination-out' : 'source-over';
  context.strokeStyle = context.fillStyle = stroke.color ?? (stroke.highlight ? '#bf8c08' : '#123a47');
  context.globalAlpha = stroke.highlight && !stroke.erase ? .35 : 1;
  context.lineCap = 'round';
  for (let index = from; index < stroke.points.length; index++) {
    const to = stroke.points[index], previous = stroke.points[index - 1];
    const size = stroke.erase ? 34 : stroke.highlight ? (stroke.width ?? 20) : (stroke.width ?? 3) * (.4 + 2 * to.pressure + to.tilt);
    if (!previous || previous.x === to.x && previous.y === to.y) { context.beginPath(); context.arc(to.x, to.y, size / 2, 0, Math.PI * 2); context.fill(); }
    else { context.lineWidth = size; context.beginPath(); context.moveTo(previous.x, previous.y); context.lineTo(to.x, to.y); context.stroke(); }
  }
}
type Placement = { at: number; blockStart: number; base: string; identity: symbol };
export function InkPad({ capturePlacement, onInsert, onInsertText, docId, context: documentContext, store, nativeCapture, clearNative, handwriting, locate }: {
  capturePlacement: () => Placement;
  onInsert: (url: string, label: string, placement: Placement, nearby: boolean, previousUrl?: string) => boolean;
  onInsertText: (text: string, placement: Placement, nearby: boolean) => boolean;
  docId: string; context: () => { markdown: string; settings: ExportSettings };
  store?: EditorHost['ink']; nativeCapture?: EditorHost['captureNativeInk']; locate: (offset: number) => void;
  handwriting?: EditorHost['handwriting'];
  clearNative?: EditorHost['clearNativeInk'];
}) {
  const { locale, dir } = useLocale(); const fa = locale === 'fa';
  const [open, setOpen] = useState(false), [nearby, setNearby] = useState(false), [message, setMessage] = useState(''), [busy, setBusy] = useState(false), [drawing, setDrawing] = useState(false);
  const [, setRevision] = useState(0);
  const [tool, setTool] = useState<'pen' | 'highlight' | 'erase' | 'select'>('pen'), [allowTouch, setAllowTouch] = useState(false), [label, setLabel] = useState(''), [color, setColor] = useState('#123a47'), [thickness, setThickness] = useState(3), [count, setCount] = useState(0), [selected, setSelected] = useState<Set<number>>(new Set()), [records, setRecords] = useState<InkRecord[]>([]);
  const placement = useRef<Placement | null>(null), canvas = useRef<HTMLCanvasElement>(null), strokes = useRef<InkStroke[]>([]), history = useRef<InkStroke[][]>([]), future = useRef<InkStroke[][]>([]);
  const recordId = useRef(newDocumentId()), anchor = useRef<TextAnchor | null>(null), embedded = useRef<string | undefined>(undefined), labelRef = useRef(label);
  const nativePending = useRef(false);
  const pending = useRef<{ id: number; stroke: InkStroke; selection: boolean } | null>(null);
  const alive = useRef(true), sequence = useRef(Promise.resolve());
  const title = fa ? 'درج طرح با قلم' : 'Insert ink sketch';
  labelRef.current = label;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const redraw = () => { const ctx = canvas.current?.getContext('2d'); if (ctx) { ctx.clearRect(0, 0, width, height); for (const stroke of strokes.current) draw(ctx, stroke); } };
  const refreshRecords = async () => { if (store) { const result = await store.list(docId); if (alive.current) setRecords(result); } };
  const snapshot = (): InkRecord | null => {
    if (!canvas.current || !placement.current) return null;
    return validateInk({ version: 1, id: recordId.current, label: labelRef.current.trim() || (fa ? 'طرح بدون عنوان' : 'Untitled sketch'), strokes: strokes.current, preview: canvas.current.toDataURL('image/png'), embeddedUrl: embedded.current, nativePending: nativePending.current, anchor: anchor.current, modified: Date.now() });
  };
  const persist = async () => {
    if (!store || !placement.current || pending.current) return;
    const record = snapshot(); if (!record) return;
    const fallback = documentContext();
    const task = sequence.current.catch(() => undefined).then(() => store.save(docId, record, fallback)); sequence.current = task;
    try { await task; } catch { if (alive.current) setMessage(fa ? 'ذخیرهٔ جوهر انجام نشد؛ پنجره را باز نگه دارید یا طرح را در سند درج کنید.' : 'Ink could not be saved. Keep this dialog open or insert the sketch into the document.'); throw new Error('INK_SAVE_FAILED'); }
    await refreshRecords();
  };
  const anchorHere = (captured: Placement) => {
    return inkBlockAnchor(captured.base, captured.blockStart, captured.at);
  };
  useEffect(() => { if (open) redraw(); }, [open]);
  useEffect(() => { if (!open || !count) return; const timer = setTimeout(() => { void persist().catch(() => undefined); }, 250); return () => clearTimeout(timer); }, [label]);
  const commit = (next: InkStroke[]) => {
    history.current = [...history.current.slice(-39), strokes.current]; while (history.current.length > 1 && history.current.reduce((total, entry) => total + entry.reduce((sum, stroke) => sum + stroke.points.length, 0), 0) > 300000) history.current.shift(); future.current = []; strokes.current = next; setRevision(value => value + 1); setCount(next.length); setSelected(new Set()); redraw(); const task = persist(); void task.catch(() => undefined); return task;
  };
  const captureNative = async () => {
    if (!nativeCapture || !store) return;
    if (!labelRef.current.trim()) { labelRef.current = fa ? 'پیش‌نویس قلم بومی' : 'Native ink draft'; setLabel(labelRef.current); }
    nativePending.current = true;
    const record = snapshot(); if (!record) return;
    await sequence.current.catch(() => undefined);
    const result = await captureInkDraft(docId, record, input => store.save(docId, input, documentContext()), nativeCapture);
    if (result) { nativePending.current = false; await commit(result); }
    await refreshRecords();
  };
  const editRecord = async (id: string, resume = false) => {
    if (!store) return; setBusy(true);
    try {
      if (count || nativePending.current) await persist();
      const latest = await store.list(docId), record = latest.find(item => item.id === id);
      if (!record) throw new Error();
      recordId.current = record.id; strokes.current = record.strokes; embedded.current = placement.current?.base.includes(record.preview) ? record.preview : record.embeddedUrl;
      anchor.current = record.anchor; nativePending.current = !!record.nativePending; labelRef.current = record.label; setLabel(record.label); setCount(record.strokes.length);
      history.current = []; future.current = []; setSelected(new Set()); setRecords(latest); redraw();
      if (resume) await captureNative();
    } catch { setMessage(fa ? 'بازکردن جوهر انجام نشد؛ نسخهٔ محفوظ را نگه دارید.' : 'Could not open ink. Keep the saved version.'); }
    finally { setBusy(false); }
  };
  const attachRecord = async (id: string) => {
    if (!store) return;
    const nextAnchor = anchorHere(capturePlacement()); setBusy(true);
    try {
      if (count || nativePending.current) await persist();
      const latest = (await store.list(docId)).find(item => item.id === id);
      if (!latest) throw new Error();
      await store.save(docId, { ...latest, anchor: nextAnchor, modified: Date.now() }, documentContext());
      if (recordId.current === id) anchor.current = nextAnchor;
      await refreshRecords();
    } catch { setMessage(fa ? 'اتصال انجام نشد.' : 'Could not attach the annotation.'); }
    finally { setBusy(false); }
  };
  const changeOpen = (next: boolean) => {
    if (!next && busy) return;
    pending.current = null; setDrawing(false);
    if (next) {
      const captured = capturePlacement(); placement.current = captured; setNearby(captured.at < captured.base.length);
      if (!strokes.current.length && !nativePending.current) { recordId.current = newDocumentId(); anchor.current = anchorHere(captured); embedded.current = undefined; }
      void refreshRecords().catch(() => setMessage(fa ? 'فهرست جوهر خوانده نشد.' : 'Could not load ink.'));
    } else if (count || nativePending.current) void persist().catch(() => undefined);
    setOpen(next);
  };
  const point = (rect: DOMRect, raw: globalThis.PointerEvent): InkPoint => ({ x: Math.max(0, Math.min(width, (raw.clientX - rect.left) * width / rect.width)), y: Math.max(0, Math.min(height, (raw.clientY - rect.top) * height / rect.height)), pressure: Math.max(0, Math.min(1, raw.pressure || .5)), tilt: Math.min(1, Math.hypot(raw.tiltX, raw.tiltY) / 90), orientation: Math.atan2(raw.tiltY || 0, raw.tiltX || 0), time: Math.max(0, raw.timeStamp) });
  const finish = (event: PointerEvent<HTMLCanvasElement>, save: boolean) => {
    const active = pending.current; if (!active || active.id !== event.pointerId) return;
    pending.current = null; setDrawing(false);
    if (save && active.selection) { setSelected(new Set(strokes.current.flatMap((stroke, index) => stroke.points.some(p => insideInkLasso(p, active.stroke.points)) ? [index] : []))); redraw(); }
    else if (save) commit([...strokes.current, active.stroke]); else redraw();
  };
  const transform = (dx: number, dy: number, scale = 1) => {
    if (!selected.size || pending.current) return;
    const points = strokes.current.flatMap((stroke, index) => selected.has(index) ? stroke.points : []);
    const cx = points.reduce((sum, p) => sum + p.x, 0) / points.length, cy = points.reduce((sum, p) => sum + p.y, 0) / points.length;
    commit(strokes.current.map((stroke, index) => !selected.has(index) ? stroke : { ...stroke, points: stroke.points.map(p => ({ ...p, x: Math.max(0, Math.min(width, cx + (p.x - cx) * scale + dx)), y: Math.max(0, Math.min(height, cy + (p.y - cy) * scale + dy)) })) }));
  };
  return <Dialog open={open} onOpenChange={changeOpen}>
    <DialogTrigger asChild><Button variant="ghost" size="sm"><PenLine aria-hidden="true" />{title}</Button></DialogTrigger>
    <DialogContent aria-describedby={undefined} dir={dir} className="max-h-[90dvh] overflow-auto sm:max-w-3xl">
      <DialogTitle>{title}</DialogTitle>
      {store && <details><summary className="min-h-12 cursor-pointer py-3">{fa ? 'طرح‌ها و حاشیه‌های محفوظ' : 'Saved sketches and annotations'}</summary><p className="text-sm">{fa ? 'برای انتقال جوهر قابل ویرایش، پشتیبان سند را ذخیره کنید؛ فایل Markdown تصویر معمولی را نگه می‌دارد.' : 'Use a workspace backup to transfer editable ink. The Markdown file contains a regular image.'}</p><ul className="max-h-56 space-y-3 overflow-auto">{records.map(record => {
        const base = placement.current?.base ?? ''; const offset = record.anchor ? resolveTextAnchor(base, record.anchor, textRevision(base)) : null;
        return <li key={record.id} className="rounded border p-2"><img className="max-h-24 max-w-full" src={record.preview} alt={record.label} /><p>{record.label} — {record.anchor ? offset === null ? (fa ? 'نیازمند اتصال دوباره' : 'Needs reattachment') : (fa ? 'متصل به متن' : 'Attached to text') : (fa ? 'طرح آزاد' : 'Free sketch')}</p><div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={drawing || busy} variant="outline" onClick={() => { void editRecord(record.id); }}>{fa ? 'ویرایش جوهر' : 'Edit ink'}</Button>
          {record.nativePending && nativeCapture && <Button size="sm" disabled={drawing || busy} variant="outline" onClick={() => { void editRecord(record.id, true); }}>{fa ? 'بازگشت به قلم بومی ناتمام' : 'Resume native ink draft'}</Button>}
          {offset !== null && <Button size="sm" variant="outline" onClick={() => { changeOpen(false); locate(offset); }}>{fa ? 'رفتن به متن' : 'Locate text'}</Button>}
          <Button size="sm" variant="outline" disabled={busy || drawing} onClick={() => { void attachRecord(record.id); }}>{fa ? 'اتصال به بند جاری' : 'Attach to current block'}</Button>
          <Button size="sm" variant="ghost" disabled={busy || drawing} onClick={() => { setBusy(true); void sequence.current.catch(() => undefined).then(async () => { await clearNative?.(`${docId}/${record.id}`); await store.remove(docId, record.id); }).then(() => { if (recordId.current === record.id) { strokes.current = []; history.current = []; future.current = []; embedded.current = undefined; nativePending.current = false; recordId.current = newDocumentId(); setCount(0); setLabel(''); redraw(); } return refreshRecords(); }).catch(() => setMessage(fa ? 'حذف انجام نشد.' : 'Could not remove ink.')).finally(() => setBusy(false)); }}>{fa ? 'حذف جوهر؛ حفظ تصویر سند' : 'Remove ink data; keep document image'}</Button>
        </div></li>;
      })}</ul></details>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={busy || drawing || !!count && !store} onClick={() => {
          setBusy(true); void persist().then(() => { const captured = capturePlacement(); placement.current = captured; recordId.current = newDocumentId(); strokes.current = []; history.current = []; future.current = []; embedded.current = undefined; nativePending.current = false; anchor.current = anchorHere(captured); labelRef.current = ''; setLabel(''); setCount(0); setSelected(new Set()); redraw(); return refreshRecords(); }).catch(() => undefined).finally(() => setBusy(false));
        }}>{fa ? 'طرح تازه' : 'New sketch'}</Button>
        {(['pen', 'highlight', 'erase', 'select'] as const).map((value, index) => <Button key={value} size="sm" disabled={busy} variant={tool === value ? 'default' : 'outline'} aria-pressed={tool === value} onClick={() => setTool(value)}>{(fa ? ['قلم', 'هایلایتر', 'پاک‌کن', 'انتخاب کمندی'] : ['Pen', 'Highlighter', 'Eraser', 'Lasso selection'])[index]}</Button>)}
        <Button size="sm" disabled={busy} variant="outline" aria-pressed={allowTouch} onClick={() => setAllowTouch(!allowTouch)}>{fa ? 'رسم با انگشت' : 'Draw with touch'}</Button>
        <Button size="sm" disabled={busy || drawing || !history.current.length} variant="outline" onClick={() => { const previous = history.current.pop(); if (!previous) return; setRevision(value => value + 1); setSelected(new Set()); future.current.push(strokes.current); strokes.current = previous; setCount(previous.length); redraw(); void persist().catch(() => undefined); }}>{fa ? 'بازگردانی' : 'Undo stroke'}</Button>
        <Button size="sm" disabled={busy || drawing || !future.current.length} variant="outline" onClick={() => { const next = future.current.pop(); if (!next) return; setRevision(value => value + 1); setSelected(new Set()); history.current.push(strokes.current); strokes.current = next; setRevision(value => value + 1); setCount(next.length); redraw(); void persist().catch(() => undefined); }}>{fa ? 'انجام دوباره' : 'Redo stroke'}</Button>
        <label>{fa ? 'رنگ' : 'Color'}<input type="color" disabled={busy || drawing} value={color} onChange={event => setColor(event.target.value)} /></label>
        <label>{fa ? 'ضخامت' : 'Width'}<input type="range" min={1} max={30} value={thickness} disabled={busy || drawing} onChange={event => setThickness(Number(event.target.value))} /></label>
      </div>
      {selected.size > 0 && <div className="flex flex-wrap gap-2"><span>{selected.size} {fa ? 'خط انتخاب شده' : 'selected strokes'}</span>{[[10, 0, '→'], [-10, 0, '←'], [0, -10, '↑'], [0, 10, '↓']].map(([x, y, label]) => <Button key={label} size="sm" variant="outline" onClick={() => transform(Number(x), Number(y))}>{label}</Button>)}<Button size="sm" variant="outline" onClick={() => transform(0, 0, 1.1)}>{fa ? 'بزرگ‌تر' : 'Enlarge'}</Button><Button size="sm" variant="outline" onClick={() => transform(0, 0, .9)}>{fa ? 'کوچک‌تر' : 'Shrink'}</Button><Button size="sm" variant="outline" onClick={() => commit(strokes.current.filter((_stroke, index) => !selected.has(index)))}>{fa ? 'حذف انتخاب' : 'Delete selection'}</Button></div>}
      <canvas ref={canvas} width={width} height={height} aria-label={fa ? 'بوم رسم' : 'Drawing canvas'} className="block w-full cursor-crosshair rounded border bg-white" style={{ touchAction: allowTouch ? 'none' : 'pan-y' }}
        onPointerDown={event => {
          if (busy || pending.current || count >= 250 || strokes.current.reduce((sum, stroke) => sum + stroke.points.length, 0) >= 96000 || event.pointerType === 'touch' && !allowTouch || event.pointerType === 'mouse' && event.button !== 0) return;
          const stroke: InkStroke = { points: [point(event.currentTarget.getBoundingClientRect(), event.nativeEvent)], erase: tool === 'erase' || event.pointerType === 'pen' && !!(event.buttons & (2 | 32)), highlight: tool === 'highlight', color: tool === 'select' ? '#3485f0' : color, width: tool === 'highlight' ? Math.min(50, thickness * 3) : thickness };
          pending.current = { id: event.pointerId, stroke, selection: tool === 'select' }; setDrawing(true); event.currentTarget.setPointerCapture(event.pointerId);
          const ctx = event.currentTarget.getContext('2d'); if (ctx) draw(ctx, stroke);
        }}
        onPointerMove={event => {
          const active = pending.current; if (!active || active.id !== event.pointerId) return;
          const raw = event.nativeEvent, samples = raw.getCoalescedEvents?.() ?? [], start = active.stroke.points.length, rect = event.currentTarget.getBoundingClientRect();
          for (const sample of (samples.length ? samples : [raw]).slice(0, Math.max(0, 4000 - start))) active.stroke.points.push(point(rect, sample));
          const ctx = event.currentTarget.getContext('2d'); if (ctx) draw(ctx, active.stroke, start);
        }} onPointerUp={event => finish(event, true)} onPointerCancel={event => finish(event, false)} onLostPointerCapture={event => finish(event, false)} />
      {nativeCapture && <Button variant="outline" disabled={busy || drawing || !store} onClick={() => {
        setBusy(true); void captureNative().catch(() => setMessage(fa ? 'ورودی قلم بومی انجام نشد؛ پیش‌نویس محفوظ را بررسی کنید.' : 'Native ink capture failed. Check the saved draft.')).finally(() => setBusy(false));
      }}>{fa ? 'رسم با لایهٔ بومی قلم' : 'Draw with native ink'}</Button>}
      {handwriting && <InkHandwriting service={handwriting} strokes={() => strokes.current} insert={text => !!placement.current && onInsertText(text, placement.current, nearby)} />}
      <Input value={label} maxLength={120} onChange={event => setLabel(event.target.value)} disabled={busy} aria-label={fa ? 'توضیح طرح' : 'Sketch description'} placeholder={fa ? 'توضیح طرح' : 'Sketch description'} />
      {placement.current && placement.current.at < placement.current.base.length && <Button size="sm" variant="outline" aria-pressed={nearby} onClick={() => setNearby(!nearby)}>{fa ? 'درج بعد از بند جاری' : 'Insert after current block'}</Button>}
      <div className="flex flex-wrap gap-2"><Button disabled={busy || drawing || !count || !label.trim()} onClick={() => {
        if (!placement.current) return; setBusy(true); setMessage('');
        void (async () => { await persist(); const record = snapshot(); if (!record || !onInsert(record.preview, record.label, placement.current!, nearby, embedded.current)) throw new Error(); embedded.current = record.preview; if (store) await store.save(docId, { ...record, embeddedUrl: record.preview }, documentContext()); strokes.current = []; history.current = []; future.current = []; setCount(0); setLabel(''); setOpen(false); })().catch(() => setMessage(fa ? 'طرح درج نشد؛ نسخه یا اندازهٔ سند را بررسی کنید. جوهر محفوظ را می‌توانید دوباره باز کنید.' : 'Could not insert the sketch. Check the document version or size. Saved ink can be reopened.')).finally(() => setBusy(false));
      }}>{fa ? 'افزودن طرح به سند' : 'Add sketch to document'}</Button>
      {store && <Button variant="outline" disabled={busy || drawing || !count || !label.trim()} onClick={() => {
        const record = snapshot(); if (!record || !placement.current || !onInsert(record.preview, record.label, placement.current, nearby, embedded.current)) { setMessage(fa ? 'درج تصویر انجام نشد.' : 'Could not insert the image.'); return; }
        strokes.current = []; setCount(0); setOpen(false);
      }}>{fa ? 'درج فقط تصویر؛ بدون جوهر قابل ویرایش' : 'Insert image only; without editable ink'}</Button>}
      {store && <Button variant="outline" disabled={busy || drawing || !count} onClick={() => { setBusy(true); void persist().then(refreshRecords).then(() => setMessage(fa ? 'حاشیه روی دستگاه ذخیره شد؛ متن Markdown تغییر نکرد.' : 'Annotation saved on this device; Markdown text was preserved.')).catch(() => undefined).finally(() => setBusy(false)); }}>{fa ? 'ذخیرهٔ حاشیه بدون درج تصویر' : 'Save annotation without inserting image'}</Button>}</div>
      {message && <p role="status">{message}</p>}
    </DialogContent>
  </Dialog>;
}
