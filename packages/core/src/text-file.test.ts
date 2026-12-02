import { describe, expect, it } from 'vitest';
import { applyTextareaEdit, decodeTextFile, encodeTextFile } from './text-file';

describe('source file text', () => {
  it.each(['utf8', 'utf8-bom', 'utf16-le', 'utf16-be'] as const)('round-trips %s with mixed newlines and bidirectional text', encoding => {
    const source = '\ufeffسلام React 🙂\r\nTitle\n\rTail\n';
    const bytes = encodeTextFile(source, encoding);
    // An initial BOM is an encoding marker in UTF-8, so use explicit BOM for literal U+FEFF.
    if (encoding === 'utf8') {
      expect(decodeTextFile(bytes).text).toBe(source.slice(1));
    } else {
      expect(decodeTextFile(bytes)).toEqual({ text: source, encoding });
    }
  });

  it('rejects undecodable or binary inputs before saving a lossy copy', () => {
    for (const bytes of [[0xff], [0, 0, 0xfe, 0xff], [0xff, 0xfe, 65], [0, 1]]) {
      expect(() => decodeTextFile(Uint8Array.from(bytes))).toThrow();
    }
  });

  it('retains the EOL sequences outside the edit', () => {
    expect(applyTextareaEdit('الف\r\nکتاب\nOld\rEnd', 'الف\nکتاب‌ها\nOld\nEnd')).toBe('الف\r\nکتاب‌ها\nOld\rEnd');
    expect(applyTextareaEdit('A\r\nB\n', 'A\nB\n')).toBe('A\r\nB\n');
    expect(applyTextareaEdit('A\r\nB\n', 'AA\nB\nC')).toBe('AA\r\nB\r\nC');
  });
});
