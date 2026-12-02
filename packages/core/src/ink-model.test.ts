import { describe, expect, it } from 'vitest';
import { insideInkLasso, validateInk, inkBlockAnchor, type InkRecord } from './ink-model';
import { createTextAnchor } from './text-anchor';
import { resolveTextAnchor } from './text-anchor';
const record = (): InkRecord => ({ version: 1, id: 'one', label: 'یادداشت', modified: 1, preview: 'data:image/png;base64,AAAA', anchor: createTextAnchor('متن فارسی', 0, 3), strokes: [{ erase: false, highlight: false, points: [{ x: 20, y: 30, pressure: .7, tilt: .2, time: 12 }] }] });
describe('portable editable ink', () => {
  it('anchors only its paragraph and survives changes to preceding text', () => {
    const source = 'First.\n\nSecond.', start = source.indexOf('Second.');
    const anchor = inkBlockAnchor(source, start, source.length)!;
    expect(anchor.quote).toBe('Second.'); expect(resolveTextAnchor(source, anchor)).toBe(start);
    const changed = 'Changed earlier paragraph.\n\nSecond.';
    expect(resolveTextAnchor(changed, anchor)).toBe(changed.indexOf('Second.'));
    expect(resolveTextAnchor('Second.\n\nSecond.', anchor)).toBeNull();
  });
  it('detaches stored strokes and anchors from mutable caller objects', () => {
    const input = record(), stored = validateInk(input);
    input.strokes[0].points[0].x = 800;
    input.anchor!.quote = 'changed';
    expect(stored.strokes[0].points[0].x).toBe(20);
    expect(stored.anchor!.quote).toBe('متن');
  });
  it('rejects invalid coordinates, excessive input and executable preview URLs', () => {
    expect(() => validateInk({ ...record(), preview: 'javascript:alert(1)' })).toThrow();
    const invalid = record(); invalid.strokes[0].points[0].pressure = Infinity;
    expect(() => validateInk(invalid)).toThrow();
    const huge = record(); huge.strokes[0].points = Array(4001).fill(huge.strokes[0].points[0]);
    expect(() => validateInk(huge)).toThrow();
    expect(insideInkLasso(record().strokes[0].points[0], [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 50 }, { x: 0, y: 50 }])).toBe(true);
    expect(insideInkLasso({ x: 80, y: 80, pressure: 1, tilt: 0 }, [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 50 }])).toBe(false);
  });
  it('preserves bounded stylus azimuth and rejects invalid angles', () => {
    const input = record(); Object.assign(input.strokes[0].points[0], { orientation: .3 });
    expect(validateInk(input).strokes[0].points[0]).toHaveProperty('orientation', .3);
    Object.assign(input.strokes[0].points[0], { orientation: 10 });
    expect(() => validateInk(input)).toThrow('INK_INVALID');
  });
});
