import type { Page } from '@playwright/test';

export async function openDocumentTools(page: Page) {
  const panel = page.locator('.document-utilities');
  if (await panel.getAttribute('open') === null) {
    await panel.locator('summary').click();
  }
}
