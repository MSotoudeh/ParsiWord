import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { ListTree } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { createTextAnchor, resolveTextAnchor, textRevision, type TextAnchor } from './text-anchor';
import { markdownContext } from './markdown';
import { findPersianText } from './editor-search';
import { useLocale } from './locale';
import type { Heading, PhrasingContent } from 'mdast';

function headingText(node: PhrasingContent): string {
  if ('children' in node) return node.children.map(headingText).join('');
  if ('alt' in node) return node.alt ?? '';
  return 'value' in node ? node.value : '';
}

export function ReaderOutline({ markdown, preview, fileName, docId }: { markdown: string; preview: RefObject<HTMLDivElement | null>; fileName?: string; docId?: string }) {
  const { locale, dir } = useLocale();
  const fa = locale === 'fa';
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [previous, setPrevious] = useState<{ page: number; pane: number } | null>(null);
  const [progress, setProgress] = useState(0);
  const [unresolved, setUnresolved] = useState(false);
  const unresolvedRef = useRef(false);
  const revision = useMemo(() => textRevision(markdown), [markdown]);
  const [active, setActive] = useState<string>();
  const storageKey = useMemo(() => {
    if (docId) return `parsiword-reading:document:${docId}`;
    if (!fileName) return null;
    let hash = 2166136261;
    for (let index = 0; index < markdown.length; index++) hash = Math.imul(hash ^ markdown.charCodeAt(index), 16777619);
    return `parsiword-reading:${fileName}:${markdown.length}:${hash >>> 0}`;
  }, [docId, fileName, markdown]);
  useEffect(() => {
    const panel = preview.current;
    if (!panel) return;
    let frame = 0;
    let timer: number | undefined;
    let blocks: HTMLElement[] = [];
    let headings: HTMLElement[] = [];
    let pendingRestore: number | undefined;
    const refresh = () => {
      blocks = [...panel.querySelectorAll<HTMLElement>('[data-source-start]')];
      headings = blocks.filter(block => /^H[1-6]$/.test(block.tagName));
      if (pendingRestore !== undefined && blocks.length) {
        const offset = pendingRestore; pendingRestore = undefined;
        (blocks.find((block, index) => Number(block.dataset.sourceStart) <= offset && (!blocks[index + 1] || Number(blocks[index + 1].dataset.sourceStart) > offset)) ?? blocks[0]).scrollIntoView({ block: 'start' });
      }
    };
    const lastMatching = (items: HTMLElement[], matches: (node: HTMLElement) => boolean) => {
      let from = 0;
      let to = items.length;
      while (from < to) {
        const middle = Math.floor((from + to) / 2);
        if (matches(items[middle])) from = middle + 1;
        else to = middle;
      }
      return items[from - 1];
    };
    refresh();
    const localScroll = () => panel.scrollHeight > panel.clientHeight + 1 && getComputedStyle(panel).overflowY !== 'visible';
    const measure = () => {
      if (pendingRestore !== undefined) return;
      const top = localScroll() ? panel.getBoundingClientRect().top : 0;
      const target = lastMatching(blocks, block => block.getBoundingClientRect().top <= top + 28) ?? blocks[0];
      if (!target) return;
      const index = Number(target.dataset.sourceStart);
      const height = localScroll() ? panel.scrollHeight - panel.clientHeight : 0;
      setProgress(height > 0 ? Math.round(panel.scrollTop / height * 100) : Math.round(index / Math.max(1, markdown.length) * 100));
      setActive(lastMatching(headings, node => Number(node.dataset.sourceStart) <= index)?.dataset.sourceStart);
      clearTimeout(timer);
      if (storageKey) timer = window.setTimeout(() => {
        try { if (!unresolvedRef.current) { const end = Math.min(markdown.length, index + 160); if (end > index) localStorage.setItem(storageKey, JSON.stringify(createTextAnchor(markdown, index, end, revision))); } } catch { /* Reading still works without storage. */ }
      }, 400);
    };
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => { frame = 0; measure(); });
    };
    try {
      unresolvedRef.current = false; setUnresolved(false);
      const saved = storageKey && localStorage.getItem(storageKey);
      if (saved) {
        const offset = /^\d+$/.test(saved) ? Number(saved) : resolveTextAnchor(markdown, JSON.parse(saved) as TextAnchor, revision);
        unresolvedRef.current = offset === null; setUnresolved(offset === null);
        if (offset !== null && offset > 0) { pendingRestore = offset; refresh(); }
      }
    } catch { /* Reading still works without storage. */ }
    window.addEventListener('scroll', schedule, { passive: true });
    panel.addEventListener('scroll', schedule, { passive: true });
    const observer = new ResizeObserver(schedule);
    const observerContent = new MutationObserver(() => { refresh(); schedule(); });
    observerContent.observe(panel, { childList: true, subtree: true });
    observer.observe(panel);
    const article = panel.querySelector('.rich-document');
    if (article) observer.observe(article);
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      observer.disconnect();
      observerContent.disconnect();
      window.removeEventListener('scroll', schedule);
      panel.removeEventListener('scroll', schedule);
    };
  }, [markdown, preview, storageKey, revision]);
  const headings = useMemo(() => {
    if (!open) return [];
    const tree = markdownContext(markdown).root;
    return tree.children.filter((node): node is Heading => node.type === 'heading').map(node => ({
      depth: node.depth,
      text: node.children.map(headingText).join('').trim(),
      offset: node.position?.start.offset,
    }));
  }, [open, markdown]);
  const label = fa ? 'فهرست تیترها' : 'Outline';
  return <>
    {unresolved && <Button variant="outline" size="sm" onClick={() => { unresolvedRef.current = false; setUnresolved(false); if (storageKey) { try { localStorage.removeItem(storageKey); } catch { /* Continue without storage. */ } } }}>{fa ? 'محل قبلی مبهم است؛ ادامه از اینجا' : 'Previous position is ambiguous; continue here'}</Button>}
    <progress className="h-1.5 w-14 accent-primary" max={100} value={progress} aria-label={fa ? 'پیشرفت مطالعه' : 'Reading progress'} />
    <Dialog open={open} onOpenChange={next => { setOpen(next); if (next) setQuery(''); }}>
      <DialogTrigger asChild><Button variant="outline" size="sm"><ListTree aria-hidden="true" />{label}</Button></DialogTrigger>
      <DialogContent aria-describedby={undefined} dir={dir} className="max-h-[75dvh] overflow-auto">
        <DialogTitle>{label}</DialogTitle>
        <Input aria-label={fa ? 'جست‌وجوی تیتر' : 'Find a heading'} value={query} onChange={event => setQuery(event.target.value)} />
        <ol className="grid gap-1">
          {headings.filter(item => !query.trim() || findPersianText(item.text, query.trim()).length > 0).map(item =>
            <li key={item.offset} style={{ paddingInlineStart: `${(item.depth - 1) * .75}rem` }}>
              <Button variant={active === String(item.offset) ? "secondary" : "ghost"} aria-current={active === String(item.offset) ? "location" : undefined} className="h-auto min-h-10 w-full justify-start whitespace-normal text-start" onClick={() => {
                const target = preview.current?.querySelector<HTMLElement>(`[data-source-start="${item.offset}"]`);
                if (!target) return;
                unresolvedRef.current = false; setUnresolved(false);
                setPrevious({ page: window.scrollY, pane: preview.current?.scrollTop ?? 0 });
                setOpen(false);
                requestAnimationFrame(() => {
                  target.style.scrollMarginBlockStart = '1rem';
                  target.scrollIntoView({ block: 'start' });
                });
              }}><small className="text-muted-foreground">H{item.depth}</small><bdi>{item.text || (fa ? 'بدون عنوان' : 'Untitled')}</bdi></Button>
            </li>)}
        </ol>
        {!headings.length && <p className="text-sm text-muted-foreground">{fa ? 'این سند تیتری ندارد.' : 'This document has no headings.'}</p>}
      </DialogContent>
    </Dialog>
    {previous !== null && <Button variant="ghost" size="sm" onClick={() => { window.scrollTo({ top: previous.page }); if (preview.current) preview.current.scrollTop = previous.pane; setPrevious(null); }}>{fa ? 'بازگشت به جای قبلی' : 'Back to previous position'}</Button>}
  </>;
}
