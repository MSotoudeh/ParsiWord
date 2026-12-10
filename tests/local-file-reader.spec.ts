import { openDocumentTools } from './fixtures/document-tools';
import { expect, test } from '@playwright/test';

test('reads and saves the same file, preserves encoding, and detects external edits', async ({ page }) => {
  await page.addInitScript(() => {
    let bytes = new Uint8Array([255, 254, ...Array.from('# Same\r\n\r\nOne\n\n# Same\n\nTwo', char => [char.charCodeAt(0), 0]).flat()]);
    Object.assign(window, {
      testFile: {
        getBytes: () => [...bytes],
        changeOutside: () => { bytes = Uint8Array.of(255, 254, 65, 0); },
      },
      showOpenFilePicker: async () => [{
        getFile: async () => new File([bytes], 'test.md', { type: 'text/markdown' }),
        createWritable: async () => {
          let pending = bytes;
          return { write: async (next: Uint8Array<ArrayBuffer>) => { pending = next; }, close: async () => { bytes = pending; }, abort: async () => {} };
        },
      }],
    });
  });
  await page.goto('/en/');
  await openDocumentTools(page);
  await page.getByRole('button', { name: 'Open for in-place editing' }).click();
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
  await expect(page.locator('.rich-document')).toHaveAttribute('contenteditable', 'false');
  await page.getByRole('button', { name: 'Outline', exact: true }).click();
  await expect(page.getByRole('button', { name: 'H1 Same' })).toHaveCount(2);
  await page.getByRole('button', { name: 'H1 Same' }).last().click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const mobileSwitch = page.locator('[data-mobile-view=edit]');
  if (await mobileSwitch.isVisible()) await mobileSwitch.click();
  await page.locator('.markdown-editor').fill('# Same\n\nOne!\n\n# Same\n\nTwo');
  await page.getByRole('button', { name: 'Save original' }).click();
  await expect(page.getByText('Saved to original')).toBeVisible();
  const bytes = await page.evaluate(() => (window as unknown as { testFile: { getBytes: () => number[] } }).testFile.getBytes());
  expect(bytes.slice(0, 2)).toEqual([255, 254]);
  expect(new TextDecoder('utf-16le').decode(Uint8Array.from(bytes))).toBe('# Same\r\n\r\nOne!\n\n# Same\n\nTwo');
  await page.evaluate(() => (window as unknown as { testFile: { changeOutside: () => void } }).testFile.changeOutside());
  await page.locator('.markdown-editor').fill('Local edits');
  await page.getByRole('button', { name: 'Save original' }).click();
  await expect(page.getByText('The original file changed elsewhere.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save a copy' })).toBeVisible();
});

test('shares only the selected source and applies a reviewed connector proposal', async ({ page }) => {
  const share = '83d551b8-0b75-4469-886e-467983b177a8';
  const proposal = '71ad147d-b507-4294-817d-1f6bc2fa995e';
  let submitted: unknown;
  let result: unknown;
  await page.route('https://connect.example/device/**', async route => {
    const responseHeaders = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, POST, PATCH, DELETE, OPTIONS',
      'access-control-allow-headers': 'authorization, content-type',
    };
    switch (route.request().method()) {
      case 'POST':
        submitted = route.request().postDataJSON();
        await route.fulfill({ status: 201, headers: responseHeaders, json: { id: share } });
        return;
      case 'GET':
        await route.fulfill({ headers: responseHeaders, json: [{ id: proposal, text: 'Revised section' }] });
        return;
      case 'PATCH':
        result = route.request().postDataJSON();
        await route.fulfill({ headers: responseHeaders, json: {} });
        return;
      default:
        await route.fulfill({ status: 204, headers: responseHeaders });
    }
  });
  await page.goto('/en/');
  const source = page.locator('.markdown-editor');
  await source.fill('Private\n\nShare this\n\nPrivate again');
  await source.evaluate((node: HTMLTextAreaElement) => node.setSelectionRange(9, 19));
  await openDocumentTools(page);
  await page.getByRole('button', { name: 'Connect ChatGPT and Claude' }).click();
  await page.getByRole('textbox', { name: 'MCP server URL' }).fill('https://connect.example/mcp');
  await page.getByLabel('Device token').fill('test-device-token');
  await page.getByRole('button', { name: 'Use selection in source' }).click();
  await page.getByRole('button', { name: 'Share this text for 24 hours' }).click();
  await page.getByRole('button', { name: 'Get proposals' }).click();
  expect(submitted).toEqual({ title: '', text: 'Share this' });
  await page.getByRole('button', { name: 'Proposal 1' }).click();
  await expect(page.getByText('Revised section', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Apply proposal' }).click();
  await expect.poll(() => result).toEqual({ status: 'applied' });
  await page.keyboard.press('Escape');
  await expect(source).toHaveValue('Private\n\nRevised section\n\nPrivate again');
});

test('inserts a pen sketch as a Markdown image with a description', async ({ page }) => {
  await page.goto('/en/');
  await page.locator('.markdown-editor').fill('# Notes');
  await page.getByRole('button', { name: 'Insert ink sketch' }).click();
  const canvas = page.getByLabel('Drawing canvas');
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box!.x + 40, box!.y + 40);
  await page.mouse.down();
  await page.mouse.move(box!.x + 110, box!.y + 65, { steps: 6 });
  await page.mouse.up();
  await page.getByRole('textbox', { name: 'Sketch description' }).fill('Geometry sketch');
  await page.getByRole('button', { name: 'Add sketch to document' }).click();
  await expect(page.locator('.markdown-editor')).toHaveValue(/# Notes\s+!\[Geometry sketch\]\(data:image\/png;base64,/);
});

test('exports a portable HTML document with equations, task lists and inert raw HTML', async ({ page }) => {
  await page.goto('/en/');
  const markdown = '# سلام\n\n- [x] آماده\n\n$x^2$\n\n[^note]: توضیح\n\nمتن[^note]\n\n<script>window.bad=true</script>';
  await page.locator('.markdown-editor').fill(markdown);
  await page.getByRole('button', { name: 'More export formats' }).click();
  const event = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Save HTML file' }).click();
  const file = await event;
  expect(file.suggestedFilename()).toMatch(/\.html$/);
  const { readFile } = await import('node:fs/promises');
  const html = await readFile((await file.path())!, 'utf8');
  expect(html).toContain('<h1 dir="auto">سلام</h1>');
  expect(html).toContain('<input type="checkbox" disabled checked>');
  expect(html).toContain('<math');
  expect(html).toContain('href="#note-1"');
  expect(html).toContain('&lt;script&gt;window.bad=true&lt;/script&gt;');
  expect(html).not.toContain('<script>');
});

test('opens a Markdown file from a selected notebook directory', async ({ page }) => {
  await page.addInitScript(() => {
    const file = (name: string, text: string) => ({
      kind: 'file', name, getFile: async () => new File([text], name),
    });
    const chapter = { kind: 'directory', name: 'فصل', async *values() { yield file('کتاب.md', '# Notebook chapter'); } };
    Object.assign(window, { showDirectoryPicker: async () => ({
      name: 'Notebook', async *values() { yield chapter; yield file('a.pdf', 'ignored'); yield file('index.md', '# Contents'); },
    }) });
  });
  await page.goto('/en/');
  await openDocumentTools(page);
  await page.getByRole('button', { name: 'Notebook folder' }).click();
  await page.getByRole('button', { name: 'Choose a folder' }).click();
  await page.getByRole('textbox', { name: 'Find a file by name' }).fill('كتاب');
  await expect(page.getByRole('button', { name: 'index.md' })).toHaveCount(0);
  await page.getByRole('button', { name: 'فصل/کتاب.md' }).click();
  await expect(page.getByRole('heading', { name: 'Notebook chapter' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
});

test('toggles one Markdown task while reading without normalizing the other markers', async ({ page }) => {
  await page.goto('/en/');
  const source = page.locator('.markdown-editor');
  await source.fill('# Tasks\n\n* [X] Existing\n* [ ] Next');
  await page.getByRole('button', { name: 'Read', exact: true }).click();
  await page.getByRole('button', { name: 'Document tasks' }).click();
  await expect(page.getByRole('checkbox', { name: 'Existing' })).toBeChecked();
  await page.getByRole('checkbox', { name: 'Next' }).check();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const mobileSwitch = page.locator('[data-mobile-view=edit]');
  if (await mobileSwitch.isVisible()) await mobileSwitch.click();
  await expect(source).toHaveValue('# Tasks\n\n* [X] Existing\n* [x] Next');
});
