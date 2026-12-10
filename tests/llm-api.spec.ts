import { openDocumentTools } from './fixtures/document-tools';
import { expect, test, type Page } from '@playwright/test';

const cors = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'authorization,content-type,x-api-key,anthropic-version,anthropic-dangerous-direct-browser-access' };
async function openApi(page: Page, provider = 'OpenAI Responses') {
  await openDocumentTools(page);
  await page.getByRole('button', { name: 'AI via API', exact: true }).click();
  if (provider !== 'OpenAI Responses') {
    await page.getByRole('combobox', { name: 'API type' }).click();
    await page.getByRole('option', { name: provider, exact: true }).click();
  }
  await page.getByRole('textbox', { name: 'API base URL' }).fill('https://models.example/v1');
  await page.getByRole('textbox', { name: 'Model ID' }).fill('test-model');
  await page.getByRole('textbox', { name: 'API key', exact: true }).fill('test-key-only-in-memory');
  await page.getByRole('textbox', { name: 'Editing instruction' }).fill('Make this formal.');
}
for (const provider of ['OpenAI Responses', 'OpenAI-compatible', 'Claude Messages']) {
  test(`${provider}: sends selected text, reviews before apply and clears the key on close`, async ({ page }) => {
    let body: Record<string, unknown> | undefined;
    await page.route('https://models.example/v1/**', async route => {
      if (route.request().method() === 'OPTIONS') { await route.fulfill({ status: 204, headers: cors }); return; }
      body = route.request().postDataJSON();
      const json = provider === 'OpenAI Responses' ? { status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Formal section' }] }] }
        : provider === 'Claude Messages' ? { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Formal section' }] }
        : { choices: [{ finish_reason: 'stop', message: { content: 'Formal section' } }] };
      await route.fulfill({ headers: cors, json });
    });
    await page.goto('/en/');
    const source = page.locator('.markdown-editor');
    await source.fill('Private beginning\n\nShare this\n\nPrivate ending');
    await source.evaluate((field: HTMLTextAreaElement) => field.setSelectionRange(19, 29));
    await openApi(page, provider);
    await page.getByRole('button', { name: 'Use source selection' }).click();
    await expect(page.getByRole('dialog')).toContainText('Share this');
    await page.getByRole('button', { name: 'Send and get suggestion' }).click();
    await expect(page.getByRole('button', { name: 'Apply suggestion' })).toBeVisible();
    expect(JSON.stringify(body)).not.toContain('Private beginning');
    expect(JSON.stringify(body)).not.toContain('Private ending');
    expect(JSON.stringify(body)).not.toContain('test-key-only-in-memory');
    expect(JSON.stringify(body)).toContain('Share this');
    expect(await source.inputValue()).toBe('Private beginning\n\nShare this\n\nPrivate ending');
    await page.getByRole('button', { name: 'Apply suggestion' }).click();
    await page.keyboard.press('Escape');
    await expect(source).toHaveValue('Private beginning\n\nFormal section\n\nPrivate ending');
    await openDocumentTools(page);
    await page.getByRole('button', { name: 'AI via API', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'API key', exact: true })).toHaveValue('');
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('test-key-only-in-memory');
  });
}

test('rejects a suggestion if its target changed while the request was pending', async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('https://models.example/v1/**', async route => {
    if (route.request().method() === 'OPTIONS') { await route.fulfill({ status: 204, headers: cors }); return; }
    await gate;
    await route.fulfill({ headers: cors, json: { status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Model replacement' }] }] } });
  });
  await page.goto('/en/');
  const source = page.locator('.markdown-editor');
  await source.fill('Original');
  await openApi(page);
  await page.getByRole('button', { name: 'Use entire document' }).click();
  const request = page.waitForRequest(request => request.url().endsWith('/responses') && request.method() === 'POST');
  await page.getByRole('button', { name: 'Send and get suggestion' }).click();
  await request;
  await source.fill('New local text', { force: true });
  release();
  await page.getByRole('button', { name: 'Apply suggestion' }).click();
  await expect(page.getByRole('dialog')).toContainText('The document changed');
  await page.keyboard.press('Escape');
  await expect(source).toHaveValue('New local text');
});

test('reports rate limits without exposing server error text and preserves the document', async ({ page }) => {
  await page.route('https://models.example/v1/**', route => route.fulfill({ status: route.request().method() === 'OPTIONS' ? 204 : 429, headers: cors, body: route.request().method() === 'OPTIONS' ? undefined : 'secret-provider-diagnostic' }));
  await page.goto('/en/');
  await page.locator('.markdown-editor').fill('Keep me');
  await openApi(page);
  await page.getByRole('button', { name: 'Use entire document' }).click();
  await page.getByRole('button', { name: 'Send and get suggestion' }).click();
  await expect(page.getByRole('dialog')).toContainText('Rate or quota limit');
  await expect(page.getByRole('dialog')).not.toContainText('secret-provider-diagnostic');
  await expect(page.getByRole('button', { name: 'Apply suggestion' })).toHaveCount(0);
});

test('cancels the request and ignores a late response', async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('https://models.example/v1/**', async route => {
    if (route.request().method() === 'OPTIONS') { await route.fulfill({ status: 204, headers: cors }); return; }
    await gate;
    await route.fulfill({ headers: cors, json: { status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Too late' }] }] } });
  });
  await page.goto('/en/');
  await page.locator('.markdown-editor').fill('Keep me');
  await openApi(page);
  await page.getByRole('button', { name: 'Use entire document' }).click();
  const request = page.waitForRequest(request => request.url().endsWith('/responses') && request.method() === 'POST');
  await page.getByRole('button', { name: 'Send and get suggestion' }).click();
  await request;
  await page.getByRole('button', { name: 'Cancel request' }).click();
  await expect(page.getByRole('dialog')).toContainText('Request cancelled.');
  release();
  await expect(page.getByRole('button', { name: 'Apply suggestion' })).toHaveCount(0);
});
