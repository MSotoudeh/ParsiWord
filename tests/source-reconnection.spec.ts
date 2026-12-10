import { openDocumentTools } from './fixtures/document-tools';
import { expect, test, type Page } from '@playwright/test';

async function installPicker(page: Page) {
  await page.addInitScript(() => {
    Object.assign(window, { showOpenFilePicker: async () => {
      const directory = await navigator.storage.getDirectory();
      const handle = await directory.getFileHandle('linked-note.md', { create: true });
      if (!(await handle.getFile()).size) { const writer = await handle.createWritable(); await writer.write('# Linked\n\nOriginal'); await writer.close(); }
      return [handle];
    } });
  });
}
async function writeOutside(page: Page, text: string) {
  await page.evaluate(async value => {
    const directory = await navigator.storage.getDirectory();
    const handle = await directory.getFileHandle('linked-note.md');
    const writer = await handle.createWritable(); await writer.write(value); await writer.close();
  }, text);
}
async function disk(page: Page) {
  return page.evaluate(async () => (await (await (await navigator.storage.getDirectory()).getFileHandle('linked-note.md')).getFile()).text());
}
async function editPicked(page: Page) {
  await openDocumentTools(page);
  await page.getByRole('button', { name: 'Open for in-place editing' }).click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const sourceSwitch = page.locator('[data-mobile-view=edit]');
  if (await sourceSwitch.isVisible()) await sourceSwitch.click();
}

test('reattaches a real persisted file handle after reload and saves the restored draft', async ({ page }) => {
  await installPicker(page); await page.goto('/en/'); await editPicked(page);
  const source = page.locator('.markdown-editor');
  await source.fill('# Linked\n\nLocal change');
  await page.reload();
  await expect(source).toHaveValue('# Linked\n\nLocal change');
  await page.getByRole('button', { name: 'Reconnect original', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save original', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Save original', exact: true }).click();
  await expect.poll(() => disk(page)).toBe('# Linked\n\nLocal change');
  await page.reload();
  await page.getByRole('button', { name: 'Reconnect original', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save original', exact: true })).toBeDisabled();
});

test('compares changed file content and preserves a durable copy before loading the external version', async ({ page }) => {
  await installPicker(page); await page.goto('/en/'); await editPicked(page);
  const source = page.locator('.markdown-editor');
  await page.locator('#document-title').fill('My custom title');
  await source.fill('My unsaved draft');
  await writeOutside(page, '# External version');
  await page.reload();
  await page.getByRole('button', { name: 'Reconnect original', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('My unsaved draft');
  await expect(dialog).toContainText('# External version');
  await expect.poll(() => disk(page)).toBe('# External version');
  await page.getByRole('button', { name: 'Open file version; preserve previous draft', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'External version', exact: true })).toBeVisible();
  await expect(page.locator('#document-title')).toHaveValue('My custom title');
  await openDocumentTools(page);
  await page.getByRole('button', { name: 'Documents on this device', exact: true }).click();
  await page.getByRole('button', { name: /Draft before reload/ }).click();
  await expect(source).toHaveValue('My unsaved draft');
  await expect(page.getByRole('button', { name: 'Save original', exact: true })).toHaveCount(0);
  await page.reload();
  await expect(source).toHaveValue('My unsaved draft');
});

test('refuses replacement if the disk changes a second time and allows an explicit reviewed replacement', async ({ page }) => {
  await installPicker(page); await page.goto('/en/'); await editPicked(page);
  await page.locator('.markdown-editor').fill('My local draft');
  await writeOutside(page, 'External one');
  await page.getByRole('button', { name: 'Save original', exact: true }).click();
  await expect(page.getByText('The original file changed elsewhere.')).toBeVisible();
  await page.getByRole('button', { name: 'Review file version', exact: true }).click();
  await page.screenshot({ path: '/tmp/parsiword-file-comparison.png' });
  await writeOutside(page, 'External two');
  await page.getByRole('button', { name: 'Replace file with my draft', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('The version or access changed again');
  expect(await disk(page)).toBe('External two');
  await page.getByRole('button', { name: 'Refresh file version', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('External two');
  await page.getByRole('button', { name: 'Replace file with my draft', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await disk(page)).toBe('My local draft');
});

test('reopening the same picker handle does not discard keystrokes or create a new document identity', async ({ page }) => {
  await installPicker(page); await page.goto('/en/'); await editPicked(page);
  const source = page.locator('.markdown-editor');
  await source.fill('Latest keystroke');
  await openDocumentTools(page);
  await page.getByRole('button', { name: 'Open for in-place editing' }).click();
  await expect(source).toHaveValue('Latest keystroke');
  await page.reload();
  await expect(source).toHaveValue('Latest keystroke');
});
