import { openDocumentTools } from './fixtures/document-tools';
import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

async function source(page: Page, text: string) {
  await page.goto('/en/'); await page.locator('.markdown-editor').fill(text);
}
test('previews regex in a worker and applies the reviewed replacement as one source edit', async ({ page }) => {
  await source(page, 'سلام 12\r\nHello 34');
  await openDocumentTools(page);
  await page.getByRole('button', { name: 'Advanced replace', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Regex pattern').fill('(\\d+)');
  await dialog.getByLabel('Replacement; groups such as $1').fill('[$1]');
  await dialog.getByRole('button', { name: 'Preview replacement' }).click();
  await expect(dialog).toContainText('2 matches');
  await dialog.getByRole('button', { name: 'Apply reviewed result' }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.markdown-editor')).toHaveValue('سلام [12]\nHello [34]');
  await page.locator('.markdown-editor').focus(); await page.keyboard.press('Control+z');
  await expect(page.locator('.markdown-editor')).toHaveValue('سلام 12\nHello 34');
});

test('terminates an expensive regex while keeping the original document editable', async ({ page }) => {
  const text = 'a'.repeat(60) + '!'; await source(page, text);
  await openDocumentTools(page);
  await page.getByRole('button', { name: 'Advanced replace', exact: true }).click();
  await page.getByLabel('Regex pattern').fill('(a+)+$');
  await page.getByRole('button', { name: 'Preview replacement' }).click();
  await expect(page.getByRole('status')).toContainText('too expensive', { timeout: 8000 });
  await page.keyboard.press('Escape');
  await expect(page.locator('.markdown-editor')).toHaveValue(text);
  await page.locator('.markdown-editor').fill('Still editable');
});

test('round-trips an encrypted workspace as new copies after password verification', async ({ page }) => {
  await source(page, '# خصوصی\n\nExact source *kept*');
  await openDocumentTools(page);
  await page.getByRole('button', { name: 'Backup and encryption' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Encrypt the exported file', { exact: true }).check();
  const password = dialog.getByLabel('Password for encrypted export or import');
  await password.fill('local-test-password');
  const waiting = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Save backup' }).click();
  const download = await waiting;
  const bytes = await readFile((await download.path())!);
  expect(bytes.toString()).not.toContain('Exact source');
  await dialog.locator('input[type=file]').setInputFiles({ name: 'backup.pwe', mimeType: 'application/json', buffer: bytes });
  await password.fill('wrong-password');
  await dialog.getByRole('button', { name: 'Read and preview package' }).click();
  await expect(dialog.getByRole('status')).toContainText('password is incorrect');
  await password.fill('local-test-password');
  await dialog.getByRole('button', { name: 'Read and preview package' }).click();
  await expect(dialog).toContainText('1 documents will be added');
  await dialog.getByRole('button', { name: 'Add document copies' }).click();
  await expect(dialog.getByRole('status')).toContainText('Copies added');
  await page.keyboard.press('Escape');
  await expect(page.locator('.markdown-editor')).toHaveValue('# خصوصی\n\nExact source *kept*');
  await openDocumentTools(page);
  await page.getByRole('button', { name: 'Documents on this device', exact: true }).click();
  // The current document is omitted; the imported independent copy remains.
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Pin document' })).toHaveCount(1);
});

test('manages a real OPFS notebook with content search, collision review and confirmed deletion', async ({ page }) => {
  await page.addInitScript(() => Object.assign(window, { showDirectoryPicker: async () => {
    const root = await navigator.storage.getDirectory(); const folder = await root.getDirectoryHandle('notebook', { create: true });
    for (const [name, text] of [['one.md', '# سلام فارسی'], ['two.md', '# Second']]) {
      const handle = await folder.getFileHandle(name, { create: true }); const writer = await handle.createWritable(); await writer.write(text); await writer.close();
    }
    return folder;
  } }));
  await page.goto('/en/');
  await openDocumentTools(page);
  await page.getByRole('button', { name: 'Notebook folder' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Choose a folder' }).click();
  await dialog.getByLabel('Find file contents').fill('سلام');
  await dialog.getByRole('button', { name: 'Search contents' }).click();
  await expect(dialog.getByRole('heading', { name: 'Content results (up to 200 files)' })).toBeVisible();
  await expect(dialog).toContainText('# سلام فارسی');
  await dialog.getByText('Manage files', { exact: true }).click();
  await dialog.getByLabel('File operation').click(); await page.getByRole('option', { name: 'Copy', exact: true }).click();
  await dialog.getByRole('checkbox', { name: 'Select one.md', exact: true }).check();
  await dialog.getByLabel('Target path from notebook root; a destination folder for multiple files').fill('two.md');
  await dialog.getByRole('button', { name: 'Run operation' }).click();
  await expect(dialog).toContainText('Destination exists');
  const disk = () => page.evaluate(async () => (await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle('notebook')).getFileHandle('two.md')).getFile()).text());
  expect(await disk()).toBe('# Second');
  await dialog.getByRole('button', { name: 'Replace only the listed existing destinations' }).click();
  await expect.poll(disk).toBe('# سلام فارسی');
  await dialog.getByRole('checkbox', { name: 'Select two.md', exact: true }).check();
  await dialog.getByLabel('File operation').click(); await page.getByRole('option', { name: 'Delete', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Run operation' })).toBeDisabled();
  await dialog.getByLabel('Delete the selected entries, including contents of selected folders.').check();
  await dialog.getByRole('button', { name: 'Run operation' }).click();
  await expect(dialog.getByRole('checkbox', { name: 'Select two.md', exact: true })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'one.md', exact: true })).toBeVisible();
});

test('keeps editable ink through reload and updates the same embedded image', async ({ page }) => {
  await source(page, '# Ink');
  async function draw() {
    const canvas = page.getByLabel('Drawing canvas'); const rect = await canvas.boundingBox(); expect(rect).not.toBeNull();
    await page.mouse.move(rect!.x + 25, rect!.y + 25); await page.mouse.down();
    await page.mouse.move(rect!.x + 100, rect!.y + 55, { steps: 5 }); await page.mouse.up();
  }
  await page.getByRole('button', { name: 'Insert ink sketch' }).click(); await draw();
  await page.getByLabel('Sketch description').fill('Saved geometry');
  await page.getByRole('button', { name: 'Add sketch to document' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const first = await page.locator('.markdown-editor').inputValue();
  await page.reload();
  await page.getByRole('button', { name: 'Insert ink sketch' }).click();
  await page.getByText('Saved sketches and annotations', { exact: true }).click();
  await expect(page.getByText('Saved geometry', { exact: false }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Edit ink', exact: true }).click();
  await page.getByRole('button', { name: 'Highlighter', exact: true }).click(); await draw();
  await page.getByRole('button', { name: 'Add sketch to document' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const updated = await page.locator('.markdown-editor').inputValue();
  expect(updated).not.toBe(first); expect(updated.match(/!\[Saved geometry\]/g)).toHaveLength(1);
});

test('reattaches the latest ink without reverting strokes or the new paragraph anchor', async ({ page }) => {
  await source(page, 'First.\n\nSecond.\n\nThird.');
  await page.locator('.markdown-editor').evaluate((node: HTMLTextAreaElement) => node.setSelectionRange(8, 8));
  await page.getByRole('button', { name: 'Insert ink sketch' }).click();
  async function draw() { const box = (await page.getByLabel('Drawing canvas').boundingBox())!; await page.mouse.move(box.x + 30, box.y + 30); await page.mouse.down(); await page.mouse.move(box.x + 80, box.y + 50, { steps: 4 }); await page.mouse.up(); }
  const saved = () => page.evaluate(() => new Promise<{ label: string; strokes: unknown[]; anchor: { quote: string } }>((resolve, reject) => {
    const request = indexedDB.open('parsiword-documents'); request.onerror = () => reject(request.error);
    request.onsuccess = () => { const db = request.result; const read = db.transaction('ink').objectStore('ink').getAll(); read.onsuccess = () => { resolve(read.result[0]); db.close(); }; read.onerror = () => reject(read.error); };
  }));
  await draw(); await page.getByLabel('Sketch description').fill('Original label');
  await page.getByRole('button', { name: 'Save annotation without inserting image' }).click();
  await page.getByText('Saved sketches and annotations', { exact: true }).click();
  await page.getByRole('button', { name: 'Edit ink', exact: true }).click();
  await page.getByLabel('Sketch description').fill('Latest label'); await draw();
  await expect.poll(async () => (await saved())?.strokes.length).toBe(2);
  await page.locator('.markdown-editor').evaluate((node: HTMLTextAreaElement) => node.setSelectionRange(17, 17));
  await page.getByRole('button', { name: 'Attach to current block' }).click();
  await expect.poll(async () => (await saved())?.anchor?.quote).toBe('Third.');
  await page.keyboard.press('Escape'); await page.reload();
  const record = await saved(); expect(record.strokes).toHaveLength(2); expect(record.label).toBe('Latest label'); expect(record.anchor.quote).toBe('Third.');
  await expect(page.locator('.markdown-editor')).toHaveValue('First.\n\nSecond.\n\nThird.');
});

test('retries the reviewed batch paths and invalidates replacement consent when the destination changes', async ({ page }) => {
  await page.addInitScript(() => Object.assign(window, { showDirectoryPicker: async () => {
    const root = await navigator.storage.getDirectory();
    for (const [path, text] of [['a.md', 'A'], ['b.md', 'B'], ['c.md', 'C'], ['dst/b.md', 'Old B']]) {
      const parts = path.split('/'); let parent = root;
      if (parts.length > 1) parent = await root.getDirectoryHandle(parts[0], { create: true });
      const file = await parent.getFileHandle(parts[parts.length - 1], { create: true }); const writer = await file.createWritable(); await writer.write(text); await writer.close();
    }
    return root;
  } }));
  await page.goto('/en/');
  await openDocumentTools(page);
  await page.getByRole('button', { name: 'Notebook folder' }).click();
  const dialog = page.getByRole('dialog'); await dialog.getByRole('button', { name: 'Choose a folder' }).click();
  await dialog.getByText('Manage files', { exact: true }).click();
  await dialog.getByLabel('File operation').click(); await page.getByRole('option', { name: 'Copy', exact: true }).click();
  for (const name of ['a.md', 'b.md']) await dialog.getByRole('checkbox', { name: `Select ${name}`, exact: true }).check();
  const target = dialog.getByLabel('Target path from notebook root; a destination folder for multiple files');
  await target.fill('dst'); await dialog.getByRole('button', { name: 'Run operation' }).click();
  await expect(dialog).toContainText('Destination exists');
  await dialog.getByRole('button', { name: 'Replace only the listed existing destinations' }).click();
  const disk = (path: string) => page.evaluate(async path => {
    const root = await navigator.storage.getDirectory(), parts = path.split('/');
    const directory = parts.length > 1 ? await root.getDirectoryHandle(parts[0]) : root;
    return (await (await directory.getFileHandle(parts[parts.length - 1])).getFile()).text();
  }, path);
  await expect.poll(() => disk('dst/b.md')).toBe('B'); expect(await disk('dst/a.md')).toBe('A');
  await dialog.getByRole('checkbox', { name: 'Select b.md', exact: true }).check();
  await target.fill('c.md'); await dialog.getByRole('button', { name: 'Run operation' }).click();
  await expect(dialog.getByRole('button', { name: 'Replace only the listed existing destinations' })).toBeVisible();
  await target.fill('a.md');
  await expect(dialog.getByRole('button', { name: 'Replace only the listed existing destinations' })).toHaveCount(0);
  expect(await disk('c.md')).toBe('C'); expect(await disk('a.md')).toBe('A');
});
