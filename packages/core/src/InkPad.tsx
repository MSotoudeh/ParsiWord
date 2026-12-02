import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { Eraser, PenLine, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useLocale } from './locale';

type Point = { x: number; y: number; pressure: number; tilt: number };
type Stroke = { points: Point[]; erase: boolean; highlight: boolean };
const width = 960;
const height = 480;

function draw(context: CanvasRenderingContext2D, stroke: Stroke, from = 0) {
  const { points, erase, highlight } = stroke;
  context.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
  context.strokeStyle = context.fillStyle = highlight ? '#bf8c08' : '#123a47';
  context.globalAlpha = highlight && !erase ? .35 : 1;
  context.lineCap = 'round';
  for (let index = from; index < points.length; index++) {
    const to = points[index];
    const previous = points[index - 1];
    const size = erase ? 34 : highlight ? 20 : (2 + 9 * to.pressure + 4 * to.tilt);
    if (!previous || previous.x === to.x && previous.y === to.y) {
      context.beginPath(); context.arc(to.x, to.y, size / 2, 0, Math.PI * 2); context.fill();
    } else {
      context.lineWidth = size;
      context.beginPath(); context.moveTo(previous.x, previous.y); context.lineTo(to.x, to.y); context.stroke();
    }
  }
}

export function InkPad({ capturePlacement, onInsert }: {
  capturePlacement: () => { at: number; base: string; identity: symbol };
  onInsert: (url: string, label: string, placement: { at: number; base: string; identity: symbol }, nearby: boolean) => boolean;
}) {
  const { locale, dir } = useLocale();
  const fa = locale === 'fa';
  const [open, setOpen] = useState(false);
  const [nearby, setNearby] = useState(false);
  const [error, setError] = useState(false);
  const placement = useRef<ReturnType<typeof capturePlacement> | null>(null);
  const [tool, setTool] = useState<'pen' | 'highlight' | 'erase'>('pen');
  const [allowTouch, setAllowTouch] = useState(false);
  const [label, setLabel] = useState('');
  const [count, setCount] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null);
  const strokes = useRef<Stroke[]>([]);
  const pending = useRef<{ id: number; stroke: Stroke } | null>(null);
  const title = fa ? 'درج طرح با قلم' : 'Insert ink sketch';
  const redraw = () => {
    const context = canvas.current?.getContext('2d');
    if (!context) return;
    context.clearRect(0, 0, width, height);
    for (const stroke of strokes.current) draw(context, stroke);
  };
  useEffect(() => { if (open) redraw(); }, [open]);

  const point = (rect: DOMRect, raw: globalThis.PointerEvent): Point => {
    return { x: (raw.clientX - rect.left) * width / rect.width, y: (raw.clientY - rect.top) * height / rect.height, pressure: raw.pressure || .5, tilt: Math.min(1, Math.hypot(raw.tiltX, raw.tiltY) / 90) };
  };
  const finish = (event: PointerEvent<HTMLCanvasElement>, commit: boolean) => {
    const active = pending.current;
    if (!active || active.id !== event.pointerId) return;
    pending.current = null;
    if (commit) {
      strokes.current.push(active.stroke);
      setCount(strokes.current.length);
    } else {
      redraw();
    }
  };
  const changeOpen = (next: boolean) => {
    pending.current = null;
    if (next) {
      const captured = capturePlacement();
      placement.current = captured;
      setNearby(captured.at < captured.base.length);
    }
    setError(false);
    setOpen(next);
  };

  return <Dialog open={open} onOpenChange={changeOpen}>
    <DialogTrigger asChild><Button variant="ghost" size="sm"><PenLine aria-hidden="true" />{title}</Button></DialogTrigger>
    <DialogContent aria-describedby={undefined} dir={dir} className="max-h-[90dvh] overflow-auto sm:max-w-2xl">
      <DialogTitle>{title}</DialogTitle>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant={tool === 'pen' ? 'default' : 'outline'} aria-pressed={tool === 'pen'} onClick={() => setTool('pen')}>{fa ? 'قلم' : 'Pen'}</Button>
        <Button size="sm" variant={tool === 'highlight' ? 'default' : 'outline'} aria-pressed={tool === 'highlight'} onClick={() => setTool('highlight')}>{fa ? 'هایلایتر' : 'Highlighter'}</Button>
        <Button size="sm" variant={tool === 'erase' ? 'default' : 'outline'} aria-pressed={tool === 'erase'} onClick={() => setTool('erase')}><Eraser aria-hidden="true" />{fa ? 'پاک‌کن' : 'Eraser'}</Button>
        <Button size="sm" variant="outline" aria-pressed={allowTouch} onClick={() => setAllowTouch(!allowTouch)}>{fa ? 'رسم با انگشت' : 'Draw with touch'}</Button>
        <Button size="sm" variant="ghost" disabled={!count} onClick={() => { strokes.current.pop(); setCount(strokes.current.length); redraw(); }}><RotateCcw aria-hidden="true" />{fa ? 'بازگردانی' : 'Undo stroke'}</Button>
      </div>
      <canvas aria-label={fa ? 'بوم رسم' : 'Drawing canvas'} ref={canvas} width={width} height={height}
        className="block w-full cursor-crosshair rounded-md border bg-white"
        style={{ touchAction: allowTouch ? 'none' : 'pan-y' }}
        onPointerDown={event => {
          if (pending.current || count >= 250 || event.pointerType === 'touch' && !allowTouch) return;
          if (event.pointerType === 'mouse' && event.button !== 0) return;
          const erase = tool === 'erase' || event.pointerType === 'pen' && !!(event.buttons & (2 | 32));
          const stroke = { points: [point(event.currentTarget.getBoundingClientRect(), event.nativeEvent)], erase, highlight: tool === 'highlight' };
          pending.current = { id: event.pointerId, stroke };
          event.currentTarget.setPointerCapture(event.pointerId);
          const context = event.currentTarget.getContext('2d');
          if (context) draw(context, stroke);
        }}
        onPointerMove={event => {
          const active = pending.current;
          if (!active || active.id !== event.pointerId) return;
          const raw = event.nativeEvent;
          const points = raw.getCoalescedEvents?.() ?? [];
          const start = active.stroke.points.length;
          const rect = event.currentTarget.getBoundingClientRect();
          for (const sample of (points.length ? points : [raw]).slice(0, Math.max(0, 4000 - start))) {
            active.stroke.points.push(point(rect, sample));
          }
          const context = event.currentTarget.getContext('2d');
          if (context) draw(context, active.stroke, start);
        }}
        onPointerUp={event => finish(event, true)}
        onPointerCancel={event => finish(event, false)}
        onLostPointerCapture={event => finish(event, false)} />
      <Input aria-label={fa ? 'توضیح طرح' : 'Sketch description'} placeholder={fa ? 'توضیح طرح' : 'Sketch description'}
        value={label} maxLength={120} onChange={event => setLabel(event.target.value)} />
      {placement.current && placement.current.at < placement.current.base.length && <Button variant="outline" size="sm" aria-pressed={nearby}
        onClick={() => setNearby(!nearby)}>{fa ? 'درج بعد از بند جاری' : 'Insert after current block'}</Button>}
      {error && <p role="alert">{fa ? 'طرح درج نشد. اندازه یا نسخهٔ سند را بررسی کنید.' : 'Could not insert the sketch. Check the document version and size.'}</p>}
      <Button disabled={!count || !label.trim()} onClick={() => {
        const url = canvas.current?.toDataURL('image/png');
        if (!url || !placement.current || !onInsert(url, label.trim(), placement.current, nearby)) { setError(true); return; }
        strokes.current = [];
        setCount(0);
        setLabel('');
        changeOpen(false);
      }}>{fa ? 'افزودن طرح به سند' : 'Add sketch to document'}</Button>
    </DialogContent>
  </Dialog>;
}
