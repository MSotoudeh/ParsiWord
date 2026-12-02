import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { exportWorkspace, importWorkspace } from './workspace-package';
import { defaultSettings } from './document-model';
describe('portable authenticated workspace backups', () => {
  const documents = [{ markdown: '# متن\r\n\r\n- [ ] کار\n', settings: { ...defaultSettings, title: 'یادداشت' } }, { markdown: '', settings: defaultSettings }];
  it('round-trips exact Markdown and settings, including an empty document', async () => {
    expect(await importWorkspace(await exportWorkspace(documents))).toEqual(documents);
  });
  it('detects changed document bytes in an otherwise valid unencrypted ZIP', async () => {
    const zip = await JSZip.loadAsync(await exportWorkspace(documents));
    zip.file('documents/0.json', JSON.stringify({ ...documents[0], markdown: 'silently corrupted' }));
    await expect(importWorkspace(await zip.generateAsync({ type: 'uint8array' }))).rejects.toThrow('PACKAGE_INTEGRITY');
  });
  it('restores a supported ink collection whose document record exceeds 8 MiB', async () => {
    const ink = Array.from({ length: 3 }, (_, index) => ({ version: 1 as const, id: `ink-${index}`, label: 'قلم', modified: 1, preview: 'data:image/png;base64,' + 'A'.repeat(3 * 1024 * 1024 - 100), anchor: null, strokes: [] }));
    const large = [{ ...documents[0], ink }];
    expect(await importWorkspace(await exportWorkspace(large))).toEqual(large);
    expect(await importWorkspace(await exportWorkspace(large, 'correct-passphrase'), 'correct-passphrase')).toEqual(large);
  }, 15000);
  it('encrypts the complete package, requires the password and rejects a wrong password or tampering', async () => {
    const bytes = await exportWorkspace(documents, 'correct-passphrase');
    const text = new TextDecoder().decode(bytes);
    expect(text).not.toContain('یادداشت'); expect(text).not.toContain('correct-passphrase');
    await expect(importWorkspace(bytes)).rejects.toThrow('PASSWORD_REQUIRED');
    await expect(importWorkspace(bytes, 'wrong-password')).rejects.toThrow('PASSWORD_OR_DATA_INVALID');
    expect(await importWorkspace(bytes, 'correct-passphrase')).toEqual(documents);
    const data = JSON.parse(text); data.ciphertext = (data.ciphertext[0] === 'A' ? 'B' : 'A') + data.ciphertext.slice(1);
    await expect(importWorkspace(new TextEncoder().encode(JSON.stringify(data)), 'correct-passphrase')).rejects.toThrow('PASSWORD_OR_DATA_INVALID');
  }, 15000);
  it('rejects path traversal, unsupported manifests and malformed document settings', async () => {
    const zip = new JSZip(); zip.file('../outside.json', '{}'); zip.file('manifest.json', '{}');
    await expect(importWorkspace(await zip.generateAsync({ type: 'uint8array' }))).rejects.toThrow('PACKAGE_INVALID');
    await expect(exportWorkspace([{ markdown: 'x', settings: {} as typeof defaultSettings }])).rejects.toThrow('PACKAGE_INVALID');
  });
});
