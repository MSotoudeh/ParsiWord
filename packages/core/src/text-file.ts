export const MAX_TEXT_FILE_BYTES = 2_000_004;

const marks = {
  utf8: [],
  'utf8-bom': [0xef, 0xbb, 0xbf],
  'utf16-le': [0xff, 0xfe],
  'utf16-be': [0xfe, 0xff],
} as const;

type Encoding = keyof typeof marks;

export function decodeTextFile(bytes: Uint8Array): { text: string; encoding: Encoding } {
  if (bytes.length > MAX_TEXT_FILE_BYTES) throw new RangeError('Text file is too large');
  const starts = (mark: readonly number[]) => mark.every((byte, index) => bytes[index] === byte);
  if (starts([0, 0, 0xfe, 0xff]) || starts([0xff, 0xfe, 0, 0])) throw new TypeError('Unsupported UTF-32');
  const encoding = (['utf8-bom', 'utf16-le', 'utf16-be'] as const).find(name => starts(marks[name])) ?? 'utf8';
  const charset = encoding.startsWith('utf8') ? 'utf-8' : encoding === 'utf16-le' ? 'utf-16le' : 'utf-16be';
  const text = new TextDecoder(charset, { fatal: true, ignoreBOM: true }).decode(bytes.subarray(marks[encoding].length));
  if (text.includes('\0')) throw new TypeError('Binary data in text document');
  return { text, encoding };
}

export function encodeTextFile(text: string, encoding: Encoding): Uint8Array {
  const mark = marks[encoding];
  if (encoding === 'utf8') return new TextEncoder().encode(text);
  if (encoding === 'utf8-bom') {
    const content = new TextEncoder().encode(text);
    const output = new Uint8Array(mark.length + content.length);
    output.set(mark);
    output.set(content, mark.length);
    return output;
  }
  const output = new Uint8Array(mark.length + 2 * text.length);
  output.set(mark);
  const view = new DataView(output.buffer);
  for (let index = 0; index < text.length; index++) {
    view.setUint16(mark.length + 2 * index, text.charCodeAt(index), encoding === 'utf16-le');
  }
  return output;
}

export function sameFileBytes(left: Uint8Array, right: Uint8Array): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

/** Convert a browser textarea offset to its position in the original string. */
export function textareaToSourceOffset(source: string, offset: number, start = 0): number {
  let position = start;
  while (offset-- > 0 && position < source.length) position += source.startsWith('\r\n', position) ? 2 : 1;
  return position;
}

/** Map a textarea edit back to the logical source without normalizing untouched line endings. */
export function applyTextareaEdit(source: string, value: string): string {
  const displayed = source.replace(/\r\n?/g, '\n');
  if (source === displayed || displayed === value) return source === displayed ? value : source;
  let start = 0;
  while (start < displayed.length && start < value.length && displayed[start] === value[start]) start++;
  let end = displayed.length;
  let valueEnd = value.length;
  while (end > start && valueEnd > start && displayed[end - 1] === value[valueEnd - 1]) {
    end--;
    valueEnd--;
  }
  const rawStart = textareaToSourceOffset(source, start);
  const rawEnd = textareaToSourceOffset(source, end - start, rawStart);
  const newline = source.match(/\r\n|\r|\n/)?.[0] ?? '\n';
  return source.slice(0, rawStart) + value.slice(start, valueEnd).replace(/\n/g, newline) + source.slice(rawEnd);
}
