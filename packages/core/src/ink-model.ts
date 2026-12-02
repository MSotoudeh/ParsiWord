import { createTextAnchor, type TextAnchor } from './text-anchor';
export type InkPoint = { x: number; y: number; pressure: number; tilt: number; orientation?: number; time?: number };
export type InkStroke = { points: InkPoint[]; erase: boolean; highlight: boolean; color?: string; width?: number };
export type InkRecord = { version: 1; id: string; label: string; strokes: InkStroke[]; preview: string; embeddedUrl?: string; nativePending?: boolean; anchor: TextAnchor | null; modified: number };
export function validateInk(value: unknown): InkRecord {
  const item = value as InkRecord | null;
  if (!item || item.version !== 1 || typeof item.id !== 'string' || item.id.length > 100 || !item.id || typeof item.label !== 'string' || item.label.length > 120 || !Number.isFinite(item.modified)
    || typeof item.preview !== 'string' || item.preview.length > 3 * 1024 * 1024 || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(item.preview) || !Array.isArray(item.strokes) || item.strokes.length > 250) throw new Error('INK_INVALID');
  let total = 0;
  for (const stroke of item.strokes) {
    if (!Array.isArray(stroke.points) || stroke.points.length > 4000 || typeof stroke.erase !== 'boolean' || typeof stroke.highlight !== 'boolean' || (stroke.color !== undefined && !/^#[0-9a-f]{6}$/i.test(stroke.color)) || (stroke.width !== undefined && (!Number.isFinite(stroke.width) || stroke.width < 1 || stroke.width > 50))) throw new Error('INK_INVALID');
    total += stroke.points.length;
    if (total > 100000) throw new Error('INK_LIMIT');
    for (const point of stroke.points) if (![point.x, point.y, point.pressure, point.tilt].every(Number.isFinite) || point.x < 0 || point.x > 960 || point.y < 0 || point.y > 480 || point.pressure < 0 || point.pressure > 1 || point.tilt < 0 || point.tilt > 1 || point.orientation !== undefined && (!Number.isFinite(point.orientation) || Math.abs(point.orientation) > Math.PI) || point.time !== undefined && (!Number.isFinite(point.time) || point.time < 0)) throw new Error('INK_INVALID');
  }
  if (item.embeddedUrl !== undefined && (typeof item.embeddedUrl !== 'string' || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(item.embeddedUrl) || item.embeddedUrl.length > 3 * 1024 * 1024)) throw new Error('INK_INVALID');
  if (item.nativePending !== undefined && typeof item.nativePending !== 'boolean') throw new Error('INK_INVALID');
  if (item.anchor !== null && (!item.anchor || item.anchor.version !== 1 || typeof item.anchor.quote !== 'string' || item.anchor.quote.length > 2000 || !item.anchor.quote || typeof item.anchor.before !== 'string' || item.anchor.before.length > 48 || typeof item.anchor.after !== 'string' || item.anchor.after.length > 48 || !Number.isInteger(item.anchor.offset) || item.anchor.offset < 0 || typeof item.anchor.revision !== 'string' || item.anchor.revision.length > 100)) throw new Error('INK_INVALID');
  // Retain only contract fields; no file reference or executable payload belongs here.
  return { version: 1, id: item.id, label: item.label, strokes: item.strokes.map(stroke => ({ erase: stroke.erase, highlight: stroke.highlight, color: stroke.color, width: stroke.width, points: stroke.points.map(point => ({ x: point.x, y: point.y, pressure: point.pressure, tilt: point.tilt, orientation: point.orientation, time: point.time })) })), preview: item.preview, embeddedUrl: item.embeddedUrl, nativePending: item.nativePending, anchor: item.anchor ? { version: 1, quote: item.anchor.quote, before: item.anchor.before, after: item.anchor.after, offset: item.anchor.offset, revision: item.anchor.revision } : null, modified: item.modified };
}
export function insideInkLasso(point: InkPoint, polygon: { x: number; y: number }[]) {
  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index++) {
    const a = polygon[index], b = polygon[previous];
    if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
export function validateInkCollection(value: unknown): InkRecord[] {
  if (!Array.isArray(value) || value.length > 100) throw new Error('PACKAGE_INVALID');
  const records = value.map(validateInk);
  if (new Set(records.map(record => record.id)).size !== records.length || records.some(record => JSON.stringify(record).length > 4 * 1024 * 1024) || JSON.stringify(records).length > 16 * 1024 * 1024) throw new Error('PACKAGE_INVALID');
  return records;
}

export function inkBlockAnchor(source: string, start: number, end: number): TextAnchor | null {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > source.length || end <= start) return null;
  const at = Math.max(start, end - 160);
  return { ...createTextAnchor(source, at, end), before: source.slice(Math.max(start, at - 48), at), after: '' };
}
