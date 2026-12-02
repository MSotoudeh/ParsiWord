import { describe, expect, it } from 'vitest';
import { createTextAnchor, resolveTextAnchor } from './text-anchor';
describe('text anchors across reflow and edits', () => {
  it('keeps an unchanged position and relocates it after an unrelated edit', () => {
    const text = 'پیشگفتار\n' + 'زمینه '.repeat(20) + 'متن هدف' + ' پایان'.repeat(20);
    const at = text.indexOf('متن هدف'), anchor = createTextAnchor(text, at, at + 7);
    expect(resolveTextAnchor(text, anchor)).toBe(at);
    expect(resolveTextAnchor('مقدمه تازه\n' + text, anchor)).toBe(at + 'مقدمه تازه\n'.length);
    expect(resolveTextAnchor(text.replace('متن هدف', 'حذف شد'), anchor)).toBeNull();
  });
  it('does not silently attach to one of multiple equivalent targets', () => {
    const block = 'a'.repeat(50) + 'target' + 'b'.repeat(50);
    const anchor = createTextAnchor(block, 50, 56);
    expect(resolveTextAnchor(block + '\n' + block, anchor)).toBeNull();
  });
});
