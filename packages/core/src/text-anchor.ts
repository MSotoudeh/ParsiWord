export type TextAnchor = { version: 1; quote: string; before: string; after: string; offset: number; revision: string };
export function textRevision(text: string) {
  let first = 2166136261, second = 5381;
  for (let at = 0; at < text.length; at++) { first = Math.imul(first ^ text.charCodeAt(at), 16777619); second = Math.imul(second, 33) ^ text.charCodeAt(at); }
  return `${text.length}:${first >>> 0}:${second >>> 0}`;
}
export function createTextAnchor(source: string, start: number, end: number, revision = textRevision(source)): TextAnchor {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > source.length) throw new Error('INVALID_ANCHOR');
  return { version: 1, quote: source.slice(start, end), before: source.slice(Math.max(0, start - 48), start), after: source.slice(end, end + 48), offset: start, revision };
}
export function resolveTextAnchor(source: string, anchor: TextAnchor, revision = textRevision(source)): number | null {
  if (!anchor || anchor.version !== 1 || typeof anchor.quote !== 'string' || !anchor.quote || anchor.quote.length > 2000004 || typeof anchor.before !== 'string' || typeof anchor.after !== 'string') return null;
  if (anchor.revision === revision && source.slice(anchor.offset, anchor.offset + anchor.quote.length) === anchor.quote) return anchor.offset;
  const matches: number[] = [];
  let from = 0;
  while (from <= source.length) {
    const at = source.indexOf(anchor.quote, from);
    if (at < 0) break;
    if (source.slice(Math.max(0, at - anchor.before.length), at) === anchor.before && source.slice(at + anchor.quote.length, at + anchor.quote.length + anchor.after.length) === anchor.after) matches.push(at);
    if (matches.length > 1) return null;
    from = at + 1;
  }
  return matches[0] ?? null;
}
