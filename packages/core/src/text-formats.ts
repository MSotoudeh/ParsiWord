export const textFormats = ['markdown', 'text', 'code', 'csv', 'todo', 'org', 'asciidoc', 'zim'] as const;
export type TextFormat = typeof textFormats[number];
export function detectTextFormat(name: string): TextFormat {
  const file = name.replace(/\\/g, '/').split('/').pop()?.toLowerCase() ?? '';
  if (!file || /\.(md|markdown|mdown|mkd|mkdn|mdwn|mdtxt|mdtext|workbook)$/.test(file)) return 'markdown';
  if (/^(todo|done)\.txt$/.test(file) || file.endsWith('.todo')) return 'todo';
  if (/\.(csv|tsv)$/.test(file)) return 'csv';
  if (file.endsWith('.org')) return 'org';
  if (/\.(adoc|asciidoc)$/.test(file)) return 'asciidoc';
  if (/\.(wiki|zim)$/.test(file)) return 'zim';
  if (/\.(txt|log)$/.test(file) || /^(readme|license|copying)$/.test(file)) return 'text';
  return 'code';
}
export function sourceLanguage(name: string) {
  const extension = name.split('.').pop()?.toLowerCase() ?? '';
  return ({ py: 'python', js: 'javascript', ts: 'typescript', kt: 'kotlin', sh: 'bash', h: 'c', cc: 'cpp', rs: 'rust', yml: 'yaml', tex: 'latex', toml: 'ini', makefile: 'makefile' } as Record<string, string>)[extension] ?? extension;
}
export function parseCsv(source: string, separator?: string): { delimiter: string; rows: string[][] } {
  let delimiter = separator;
  if (!delimiter) {
    const counts = new Map([',', ';', '\t', '|'].map(value => [value, 0]));
    let quoted = false;
    for (let at = 0; at < source.length; at++) {
      const char = source[at];
      if (char === '"') { if (quoted && source[at + 1] === '"') at++; else quoted = !quoted; }
      if (!quoted && /[\r\n]/.test(char)) break;
      if (!quoted && counts.has(char)) counts.set(char, counts.get(char)! + 1);
    }
    delimiter = [...counts].sort((a, b) => b[1] - a[1])[0][0];
  }
  if (!delimiter || delimiter.length !== 1) throw new Error('CSV_INVALID');
  const rows: string[][] = []; let row: string[] = [], field = '', quoted = false, closed = false;
  const cell = () => { if (row.length >= 200) throw new Error('CSV_LIMIT'); row.push(field); field = ''; closed = false; };
  const line = () => { cell(); if (rows.length >= 20000) throw new Error('CSV_LIMIT'); rows.push(row); row = []; };
  for (let at = 0; at < source.length; at++) {
    const char = source[at];
    if (quoted) {
      if (char === '"') { if (source[at + 1] === '"') { field += '"'; at++; } else { quoted = false; closed = true; } }
      else field += char;
    } else if (char === delimiter) cell();
    else if (char === '\r' || char === '\n') { if (char === '\r' && source[at + 1] === '\n') at++; line(); }
    else if (char === '"' && !field && !closed) quoted = true;
    else if (closed) { if (!/\s/.test(char)) throw new Error('CSV_INVALID'); }
    else field += char;
  }
  if (quoted) throw new Error('CSV_INVALID');
  if (field || row.length || !rows.length || closed) line();
  return { delimiter, rows };
}
export type TodoLine = { start: number; end: number; text: string; completed: boolean; due?: string; priority?: string; projects: string[]; contexts: string[] };
export function todoLines(source: string): TodoLine[] {
  let offset = 0;
  return source.split(/(?<=\n)/).flatMap(line => {
    const start = offset; offset += line.length;
    const text = line.replace(/\r?\n$/, '');
    if (!text.trim()) return [];
    return [{ start, end: start + text.length, text, completed: /^x\s/.test(text), due: /(?:^|\s)due:(\d{4}-\d{2}-\d{2})(?=\s|$)/.exec(text)?.[1], priority: /^(?:x\s+(?:\d{4}-\d{2}-\d{2}\s+)?)?\(([A-Z])\)/.exec(text)?.[1], projects: [...text.matchAll(/(?:^|\s)\+([^\s]+)/g)].map(match => match[1]), contexts: [...text.matchAll(/(?:^|\s)@([^\s]+)/g)].map(match => match[1]) }];
  });
}
export function toggleTodo(source: string, task: TodoLine, date: string) {
  if (source.slice(task.start, task.end) !== task.text || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('STALE_TASK');
  const text = task.completed ? task.text.replace(/^x\s+(?:\d{4}-\d{2}-\d{2}\s+)?/, '') : `x ${date} ${task.text}`;
  return source.slice(0, task.start) + text + source.slice(task.end);
}
export function updateTodo(source: string, task: TodoLine, values: { priority?: string; due?: string }) {
  if (source.slice(task.start, task.end) !== task.text) throw new Error('STALE_TASK');
  if (values.priority !== undefined && !/^([A-Z])?$/.test(values.priority)) throw new Error('TODO_INVALID');
  if (values.due && (!/^\d{4}-\d{2}-\d{2}$/.test(values.due) || new Date(values.due + 'T12:00:00Z').toISOString().slice(0, 10) !== values.due)) throw new Error('TODO_INVALID');
  let text = task.text;
  if (values.priority !== undefined) {
    const prefix = /^(x\s+(?:\d{4}-\d{2}-\d{2}\s+)?)?/.exec(text)![0];
    let body = text.slice(prefix.length).replace(/^\([A-Z]\)\s*/, '');
    if (values.priority) body = `(${values.priority}) ${body}`;
    text = prefix + body;
  }
  if (values.due !== undefined) {
    if (/(?:^|\s)due:\d{4}-\d{2}-\d{2}(?=\s|$)/.test(text)) text = text.replace(/(^|\s)due:\d{4}-\d{2}-\d{2}(?=\s|$)/, (_, space: string) => values.due ? `${space}due:${values.due}` : '');
    else if (values.due) text += ` due:${values.due}`;
  }
  return source.slice(0, task.start) + text + source.slice(task.end);
}
