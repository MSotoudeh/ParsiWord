import { describe, expect, it } from 'vitest';
import { regexTask } from './regex-task';
describe('reviewed regex replacements', () => {
  it('handles captures, named captures and UTF-16 offsets without rewriting unchanged source', () => {
    const result = regexTask({ text: '😀 كتاب\r\nHello 42\n', pattern: '(?<word>Hello) (\\d+)', replacement: '$<word>:$2 $$ $&', matchCase: false, multiline: true });
    expect(result.next).toBe('😀 كتاب\r\nHello:42 $ Hello 42\n');
    expect(result.matches[0]).toMatchObject({ from: 9, to: 17 });
  });
  it('advances zero-width Unicode matches and enforces the final editing limit', () => {
    expect(regexTask({ text: '😀a', pattern: '(?=a)', replacement: '-', matchCase: false, multiline: false }).next).toBe('😀-a');
    expect(() => regexTask({ text: 'a'.repeat(10000), pattern: 'a', replacement: '$\'', matchCase: true, multiline: false })).toThrow('LIMIT');
  });
});
