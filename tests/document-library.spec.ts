import { openDocumentTools } from './fixtures/document-tools';
import { expect, test } from '@playwright/test';

test('keeps same-title drafts and an empty note across reload and local reopening', async ({ page }) => {
  await page.goto('/en/');
  const source = page.locator('.markdown-editor');
  await source.fill('متن اول');
  // New flushes the current document before changing identity, even within autosave debounce.
  await page.getByRole('button', { name: 'New note', exact: true }).click();
  await source.fill('متن دوم');
  await page.getByRole('button', { name: 'New note', exact: true }).click();
  await expect(source).toHaveValue('');
  await page.reload();
  await expect(source).toHaveValue('');
  await openDocumentTools(page);
  await page.getByRole('button', { name: 'Documents on this device', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: /New note/ })).toHaveCount(1);
  await dialog.getByRole('button', { name: /New note/ }).last().click();
  await expect(source).toHaveValue('متن دوم');
  await page.reload();
  await expect(source).toHaveValue('متن دوم');
});
