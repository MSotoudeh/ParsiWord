export type SearchMatch = { from: number; to: number };
export function searchPattern(query: string, matchCase = false) {
  return new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), matchCase ? 'gu' : 'giu');
}
export function findText(text: string, query: string, matchCase = false): SearchMatch[] {
  if (!query) return [];
  return Array.from(text.matchAll(searchPattern(query, matchCase)), match => ({ from: match.index, to: match.index + match[0].length }));
}
function persianProjection(text: string, ignoreJoiner: boolean, keepOffsets: boolean) {
  let projected = '';
  const spans: SearchMatch[] = [];
  let offset = 0;
  for (const char of text) {
    const next = offset + char.length;
    if (/[\u064B-\u065F\u0670]/u.test(char) || ignoreJoiner && char === '\u200C') {
      if (keepOffsets && spans.length) spans[spans.length - 1].to = next;
    } else {
      projected += char === 'ي' || char === 'ى' ? 'ی' : char === 'ك' ? 'ک' : char;
      if (keepOffsets) {
        const span = { from: offset, to: next };
        for (let unit = offset; unit < next; unit++) spans.push(span);
      }
    }
    offset = next;
  }
  return { projected, spans };
}

export function findPersianText(text: string, query: string, matchCase = false, ignoreJoiner = false): SearchMatch[] {
  if (!query) return [];
  const source = persianProjection(text, ignoreJoiner, true);
  const needle = persianProjection(query, ignoreJoiner, false).projected;
  return findText(source.projected, needle, matchCase).map(match => ({
    from: source.spans[match.from].from,
    to: source.spans[match.to - 1].to,
  }));
}
