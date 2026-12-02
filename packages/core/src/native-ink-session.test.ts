import { expect, it } from 'vitest';
import { captureInkDraft } from './native-ink-session';
import type { InkRecord } from './ink-model';
it('records a discoverable empty native draft before launch and reuses its identity after remount', async () => {
  const saved = new Map<string, InkRecord>(), sessions: string[] = [];
  const draft: InkRecord = { version: 1, id: 'stable-sketch', label: 'Draft', strokes: [], preview: 'data:image/png;base64,AAAA', anchor: null, modified: 1 };
  const save = async (record: InkRecord) => { saved.set(record.id, structuredClone(record)); };
  const capture = async (_: unknown, session: string) => { expect(saved.has('stable-sketch')).toBe(true); sessions.push(session); return null; };
  await captureInkDraft('document', draft, save, capture);
  expect(saved.get(draft.id)).toHaveProperty('nativePending', true);
  await captureInkDraft('document', saved.get(draft.id)!, save, capture);
  expect(sessions).toEqual(['document/stable-sketch', 'document/stable-sketch']);
  await expect(captureInkDraft('document', draft, async () => { throw new Error('disk full'); }, async () => { throw new Error('must not launch'); })).rejects.toThrow('disk full');
});
