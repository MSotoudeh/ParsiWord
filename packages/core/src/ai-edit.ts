export type AiEditSnapshot = { identity: symbol; base: string; from: number; to: number };
function boundary(text: string, offset: number) {
  return offset === 0 || offset === text.length || !(text.charCodeAt(offset - 1) >= 0xD800 && text.charCodeAt(offset - 1) <= 0xDBFF && text.charCodeAt(offset) >= 0xDC00 && text.charCodeAt(offset) <= 0xDFFF);
}
/** Rebase only a unique, unchanged selection with unchanged adjacent context. */
export function proposedMarkdown(snapshot: AiEditSnapshot, current: string, identity: symbol, replacement: string): string | null {
  const { base, from, to } = snapshot;
  if (identity !== snapshot.identity || !Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to > base.length || to <= from || !boundary(base, from) || !boundary(base, to)) return null;
  let at = from;
  const selected = base.slice(from, to);
  if (current !== base) {
    // Whole-document suggestions cannot be merged with later local edits.
    if (from === 0 && to === base.length) return null;
    if (base.indexOf(selected) !== from || base.indexOf(selected, from + 1) !== -1) return null;
    at = current.indexOf(selected);
    if (at === -1 || current.indexOf(selected, at + 1) !== -1) return null;
    const before = base.slice(Math.max(0, from - 48), from);
    const after = base.slice(to, to + 48);
    if (current.slice(Math.max(0, at - before.length), at) !== before || current.slice(at + selected.length, at + selected.length + after.length) !== after) return null;
  }
  return current.slice(0, at) + replacement + current.slice(at + selected.length);
}
