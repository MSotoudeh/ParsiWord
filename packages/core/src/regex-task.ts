export type RegexJob = { text: string; pattern: string; replacement: string; matchCase: boolean; multiline: boolean };
export type RegexResult = { next: string; matches: { from: number; to: number; text: string }[]; count: number };
export function regexTask(job: RegexJob): RegexResult {
  if (!job.pattern || job.pattern.length > 2000 || job.text.length > 500000 || job.replacement.length > 4000) throw new Error('LIMIT');
  const expression = new RegExp(job.pattern, `gu${job.matchCase ? '' : 'i'}${job.multiline ? 'm' : ''}`);
  const pieces: string[] = [], matches: RegexResult['matches'] = [];
  let end = 0, size = 0, count = 0;
  for (const match of job.text.matchAll(expression)) {
    if (++count > 20000) throw new Error('LIMIT');
    const from = match.index, to = from + match[0].length;
    if (matches.length < 200) matches.push({ from, to, text: match[0] });
    const replacement = job.replacement.replace(/\$(\$|&|`|'|\d{1,2}|<[^>]+>)/g, (original, token: string) => {
      if (token === '$') return '$';
      if (token === '&') return match[0];
      if (token === '`') return job.text.slice(0, from);
      if (token === "'") return job.text.slice(to);
      if (token.startsWith('<')) return match.groups ? match.groups[token.slice(1, -1)] ?? '' : original;
      const index = Number(token);
      if (index > 0 && index < match.length) return match[index] ?? '';
      if (token.length === 2 && Number(token[0]) > 0 && Number(token[0]) < match.length) return (match[Number(token[0])] ?? '') + token[1];
      return original;
    });
    const unchanged = job.text.slice(end, from);
    size += unchanged.length + replacement.length;
    if (size > 500000) throw new Error('LIMIT');
    pieces.push(unchanged, replacement); end = to;
  }
  size += job.text.length - end;
  if (size > 500000) throw new Error('LIMIT');
  pieces.push(job.text.slice(end));
  return { next: pieces.join(''), matches, count };
}
