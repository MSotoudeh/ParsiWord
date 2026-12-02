import { useMemo, useState } from 'react';
import { ListChecks } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { markdownContext } from './markdown';
import { useLocale } from './locale';

type TaskNode = {
  type: string; value?: string; checked?: boolean | null; children?: TaskNode[];
  position?: { start: { offset?: number }; end: { offset?: number } };
};

function labelOf(node: TaskNode): string {
  return node.value ?? node.children?.map(labelOf).join('') ?? '';
}

function readTasks(markdown: string) {
  const tasks: { checked: boolean; label: string; offset: number; marker: string; depth: number }[] = [];
  const visit = (node: TaskNode, depth: number) => {
    if (node.type === 'listItem' && typeof node.checked === 'boolean') {
      const start = node.position?.start.offset;
      const content = node.children?.[0];
      const textStart = content?.position?.start.offset;
      if (start !== undefined && textStart !== undefined) {
        const prefix = markdown.slice(start, textStart);
        const check = /^(?:[*+-]|\d{1,9}[.)])[ \t]+\[([ xX])\]/.exec(prefix);
        if (check) tasks.push({
          checked: node.checked, label: labelOf(content!).trim(),
          offset: start + check[0].lastIndexOf('[') + 1, marker: check[1], depth,
        });
      }
    }
    node.children?.forEach(child => visit(child, node.type === 'listItem' ? depth + 1 : depth));
  };
  visit(markdownContext(markdown).root as TaskNode, 0);
  return tasks;
}

export function ReaderTasks({ markdown, onToggle }: {
  markdown: string;
  onToggle: (expected: string, offset: number, marker: string, checked: boolean) => void;
}) {
  const { locale, dir } = useLocale();
  const fa = locale === 'fa';
  const [open, setOpen] = useState(false);
  const tasks = useMemo(() => open ? readTasks(markdown) : [], [open, markdown]);
  const title = fa ? 'کارهای سند' : 'Document tasks';
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button variant="ghost" size="sm"><ListChecks aria-hidden="true" />{title}</Button></DialogTrigger>
    <DialogContent aria-describedby={undefined} dir={dir} className="max-h-[80dvh] overflow-auto">
      <DialogTitle>{title}</DialogTitle>
      <ul className="grid gap-1">
        {tasks.map(task => <li key={task.offset} style={{ paddingInlineStart: `${Math.min(task.depth, 6) * .5}rem` }}>
          <label className="flex min-h-10 cursor-pointer items-center gap-2 px-2">
            <input type="checkbox" className="size-4 shrink-0 accent-primary" checked={task.checked}
              onChange={event => onToggle(markdown, task.offset, task.marker, event.target.checked)} />
            <bdi className="min-w-0 break-words">{task.label || (fa ? 'کار بدون عنوان' : 'Untitled task')}</bdi>
          </label>
        </li>)}
      </ul>
      {!tasks.length && <p className="text-sm text-muted-foreground">{fa ? 'این سند چک‌لیست ندارد.' : 'This document has no task checklist.'}</p>}
    </DialogContent>
  </Dialog>;
}
