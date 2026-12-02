import { findPersianText } from './text-search';
export type NotebookScanOptions = { depth: number; maximum: number; hidden: boolean; excluded: string[] };
export const defaultNotebookScan: NotebookScanOptions = { depth: 8, maximum: 2000, hidden: false, excluded: [] };
export type NotebookMutation = { action: 'file' | 'directory' | 'rename' | 'copy' | 'move' | 'delete'; ids: string[]; target: string; replace?: boolean; recursive?: boolean; text?: string };
export type NotebookMutationResult = { id: string; path: string; status: 'ok' | 'exists' | 'error'; error?: string };
export function reviewedNotebookReplacements(command: NotebookMutation, results: NotebookMutationResult[]): NotebookMutation[] {
  if (!['copy', 'move', 'rename'].includes(command.action)) return [];
  return results.filter(result => result.status === 'exists').map(result => ({ action: command.action, ids: [result.id], target: result.path, replace: true }));
}
export function notebookPath(value: string) {
  const path = value.trim().replace(/\\/g, '/');
  if (!path || path.startsWith('/') || path.length > 1024 || /[\u0000-\u001f]/.test(path) || path.split('/').some(part => !part || part === '.' || part === '..' || part.includes(':'))) throw new Error('INVALID_PATH');
  return path;
}
export function notebookOptions(value: Partial<NotebookScanOptions>): NotebookScanOptions {
  return { depth: Math.max(0, Math.min(20, Math.trunc(value.depth ?? 8) || 0)), maximum: Math.max(10, Math.min(10000, Math.trunc(value.maximum ?? 2000) || 2000)), hidden: !!value.hidden,
    excluded: (value.excluded ?? []).filter(item => typeof item === 'string').map(item => item.trim()).filter(Boolean).slice(0, 100) };
}
export async function searchNotebook(files: { id: string; path: string; kind?: string }[], query: string, read: (id: string) => Promise<string>, signal: AbortSignal,
  progress: (done: number, total: number) => void, onResult?: (hit: { id: string; path: string; excerpt: string; offset: number }) => void): Promise<{ id: string; path: string; excerpt: string; offset: number }[]> {
  const found: { id: string; path: string; excerpt: string; offset: number }[] = [];
  if (!query.trim()) return found;
  const candidates = files.filter(file => file.kind !== 'directory');
  for (let index = 0; index < candidates.length; index++) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    const file = candidates[index];
    try {
      const text = await read(file.id);
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      const match = findPersianText(text, query.trim())[0];
      if (match) { const hit = { ...file, offset: match.from, excerpt: text.slice(Math.max(0, match.from - 60), match.to + 120) }; found.push(hit); onResult?.(hit); }
    } catch (error) { if (signal.aborted) throw error; /* Missing/unsupported files are skipped, not indexed outside the grant. */ }
    progress(index + 1, candidates.length);
    if (found.length >= 200) break;
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  return found;
}
