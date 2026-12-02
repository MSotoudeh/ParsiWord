import { describe, expect, it } from 'vitest';
import { proposedMarkdown, type AiEditSnapshot } from './ai-edit';
describe('reviewed AI edits', () => {
  const identity = Symbol();
  const base = 'مقدمه\n\n' + 'زمینه '.repeat(20) + '\n\nمتن هدف\n\n' + 'پایان '.repeat(20);
  const from = base.indexOf('متن هدف');
  const snapshot: AiEditSnapshot = { identity, base, from, to: from + 'متن هدف'.length };
  it('applies to the exact source without reformatting untouched text', () => {
    expect(proposedMarkdown(snapshot, base, identity, 'اصلاح')).toBe(base.slice(0, from) + 'اصلاح' + base.slice(snapshot.to));
  });
  it('preserves edits outside an unchanged unique selection and its context', () => {
    const current = base.replace('مقدمه', 'مقدمهٔ ویرایش‌شده');
    expect(proposedMarkdown(snapshot, current, identity, 'اصلاح')).toBe(current.replace('متن هدف', 'اصلاح'));
  });
  it('rejects edited targets, ambiguous matches and changed neighboring context', () => {
    for (const current of [base.replace('متن هدف', 'هدف تازه'), base + '\nمتن هدف', base.replace('متن هدف', 'اضافه\nمتن هدف')]) expect(proposedMarkdown(snapshot, current, identity, 'اصلاح')).toBeNull();
  });
  it('rejects another document even if the entire text matches', () => {
    expect(proposedMarkdown(snapshot, base, Symbol(), 'اصلاح')).toBeNull();
  });
  it('rejects stale whole-document suggestions and invalid UTF-16 boundaries', () => {
    expect(proposedMarkdown({ identity, base, from: 0, to: base.length }, base + 'new', identity, 'اصلاح')).toBeNull();
    expect(proposedMarkdown({ identity, base: 'a😀b', from: 2, to: 4 }, 'a😀b', identity, 'bad')).toBeNull();
  });
});
