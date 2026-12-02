import { validateInk, type InkRecord, type InkStroke } from './ink-model';
/** Record the recovery identity before leaving the WebView, including an empty sketch. */
export async function captureInkDraft(docId: string, record: InkRecord, save: (record: InkRecord) => Promise<void>, capture: (strokes: InkStroke[], session: string) => Promise<InkStroke[] | null>) {
  const pending = validateInk({ ...record, nativePending: true });
  await save(pending);
  return capture(pending.strokes, `${docId}/${pending.id}`);
}
