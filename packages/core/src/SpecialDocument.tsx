import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { CodeView } from './CodeView';
import { parseCsv, todoLines, toggleTodo, updateTodo, sourceLanguage, type TextFormat } from './text-formats';
import type { EditorHost } from './host';
import { saveBytes } from './files';
import { useLocale } from './locale';
export function SpecialDocument({ format, source, name, onChange, host }: { format: TextFormat; source: string; name: string; onChange: (base: string, next: string) => boolean; host: EditorHost }) {
  const { locale } = useLocale(); const fa = locale === 'fa';
  const [filter, setFilter] = useState('active'), [query, setQuery] = useState(''), [delimiter, setDelimiter] = useState('auto'), [message, setMessage] = useState('');
  const tasks = useMemo(() => format === 'todo' ? todoLines(source) : [], [source, format]);
  const csv = useMemo(() => { if (format !== 'csv') return null; try { return parseCsv(source, delimiter === 'auto' ? undefined : delimiter); } catch { return null; } }, [source, format, delimiter]);
  const today = new Date().toLocaleDateString('sv-SE');
  if (format === 'todo') return <section className="space-y-3 p-3">
    <Select value={filter} onValueChange={setFilter}><SelectTrigger aria-label={fa ? 'فیلتر کارها' : 'Task filter'}><SelectValue /></SelectTrigger><SelectContent>{['all', 'active', 'done', 'today', 'overdue', 'future'].map((value, index) => <SelectItem key={value} value={value}>{(fa ? ['همه', 'باز', 'انجام‌شده', 'امروز', 'عقب‌افتاده', 'آینده'] : ['All', 'Active', 'Completed', 'Today', 'Overdue', 'Future'])[index]}</SelectItem>)}</SelectContent></Select>
    <Input value={query} onChange={event => setQuery(event.target.value)} aria-label={fa ? 'جست‌وجوی کار، پروژه یا زمینه' : 'Find task, project or context'} />
    <ul className="space-y-2">{tasks.filter(task => (!query || task.text.toLocaleLowerCase().includes(query.toLocaleLowerCase())) && (filter === 'all' || filter === 'active' && !task.completed || filter === 'done' && task.completed || filter === 'today' && !task.completed && task.due === today || filter === 'overdue' && !task.completed && !!task.due && task.due < today || filter === 'future' && !task.completed && !!task.due && task.due > today)).map(task => <li key={task.start} className="flex items-start gap-3"><Checkbox checked={task.completed} disabled={host.readOnly} aria-label={task.text} onCheckedChange={() => { if (!onChange(source, toggleTodo(source, task, today))) setMessage(fa ? 'سند تغییر کرده است.' : 'The document changed.'); }} /><div className="min-w-0 flex-1"><span className="whitespace-pre-wrap break-words">{task.text}</span><details><summary className="cursor-pointer py-2 text-sm">{fa ? 'اولویت و سررسید' : 'Priority and due date'}</summary><div className="flex flex-wrap gap-2"><Select value={task.priority ?? 'none'} disabled={host.readOnly} onValueChange={value => { if (!onChange(source, updateTodo(source, task, { priority: value === 'none' ? '' : value }))) setMessage(fa ? 'سند تغییر کرده است.' : 'The document changed.'); }}><SelectTrigger className="w-32" aria-label={fa ? 'اولویت کار' : 'Task priority'}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">{fa ? 'بدون اولویت' : 'No priority'}</SelectItem>{Array.from({ length: 26 }, (_, index) => String.fromCharCode(65 + index)).map(value => <SelectItem key={value} value={value}>{value}</SelectItem>)}</SelectContent></Select><Input type="date" className="w-auto" aria-label={fa ? 'سررسید کار' : 'Task due date'} disabled={host.readOnly} value={task.due ?? ''} onChange={event => { try { if (!onChange(source, updateTodo(source, task, { due: event.target.value }))) setMessage(fa ? 'سند تغییر کرده است.' : 'The document changed.'); } catch { setMessage(fa ? 'تاریخ معتبر نیست.' : 'Invalid date.'); } }} /></div></details></div></li>)}</ul>
    <Button variant="outline" disabled={host.readOnly || !tasks.some(task => task.completed)} onClick={() => {
      const completed = tasks.filter(task => task.completed);
      void saveBytes(new TextEncoder().encode(completed.map(task => task.text).join('\n') + '\n'), 'done.txt', { extension: 'txt', label: 'Completed tasks', mime: 'text/plain' }, host).then(saved => {
        if (!saved) return;
        let next = source;
        for (const task of [...completed].reverse()) { const newline = source.slice(task.end).match(/^\r?\n/)?.[0].length ?? 0; next = next.slice(0, task.start) + next.slice(task.end + newline); }
        if (!onChange(source, next)) setMessage(fa ? 'کپی ذخیره شد؛ سند تغییر کرده و آرشیو از متن حذف نشد.' : 'A copy was saved; the document changed so tasks were not removed.');
      }).catch(() => setMessage(fa ? 'ذخیره انجام نشد.' : 'Could not save.'));
    }}>{fa ? 'ذخیرهٔ done.txt و آرشیو کارهای انجام‌شده' : 'Save done.txt and archive completed tasks'}</Button>
    {message && <p role="status">{message}</p>}
  </section>;
  if (format === 'csv') return <section className="space-y-3 p-3">
    <Select value={delimiter} onValueChange={setDelimiter}><SelectTrigger aria-label={fa ? 'جداکنندهٔ CSV' : 'CSV delimiter'}><SelectValue /></SelectTrigger><SelectContent>{[['auto', fa ? 'خودکار' : 'Automatic'], [',', 'Comma'], [';', 'Semicolon'], ['\t', 'Tab'], ['|', 'Pipe']].map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent></Select>
    {csv ? <><p>{csv.rows.length.toLocaleString(locale)} {fa ? 'ردیف؛ نمایش حداکثر ۲۰۰ ردیف، منبع کامل محفوظ است.' : 'rows; displaying up to 200 rows. The complete source is preserved.'}</p><div className="max-w-full overflow-auto"><table className="border-collapse">{<tbody>{csv.rows.slice(0, 200).map((row, index) => <tr key={index}>{row.map((cell, column) => <td key={column} className="min-w-20 whitespace-pre-wrap border px-3 py-2" dir="auto">{cell}</td>)}</tr>)}</tbody>}</table></div></> : <><p role="status">{fa ? 'CSV معتبر یا کوچک کافی برای جدول نیست؛ متن اصلی نمایش داده می‌شود.' : 'CSV is invalid or too large for the table; showing the original text.'}</p><pre className="max-w-full overflow-auto whitespace-pre-wrap">{source}</pre></>}
  </section>;
  if (format === 'code') return <CodeView source={source} language={sourceLanguage(name)} />;
  return <section className="p-3">{!['text', 'markdown'].includes(format) && <p role="status">{fa ? 'نمای متن اصلی این قالب؛ ویرایش منبع بدون تبدیل انجام می‌شود.' : 'Original-text view for this format; source editing does not convert it.'}</p>}<pre className="max-w-full overflow-auto whitespace-pre-wrap" dir="auto">{source}</pre></section>;
}
